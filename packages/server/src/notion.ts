import { createHash, randomBytes } from 'node:crypto';
import { redactSensitiveText } from './redact.ts';
import { resumeSources } from './resume-summary.ts';
import {
  validateRange,
  requireValue,
  markdownBlocks,
  richText,
  kstDate,
  monthsBefore,
} from '@weekly-worklog/shared';
import type { StatusError } from '@weekly-worklog/shared';
import type {
  Entry,
  MarkdownBlock,
  Range,
  ResumePreview,
  RichText,
} from '@weekly-worklog/shared/types';

// Notion API values are untrusted: these types list the fields this module reads,
// and the code checks the ones it depends on.
interface NotionRichText {
  plain_text?: string;
  text?: { content?: string };
}
interface NotionContent {
  rich_text?: NotionRichText[];
  checked?: boolean;
}
interface NotionObject {
  [field: string]: unknown;
  id: string;
  type: string;
  has_children?: boolean;
  archived?: boolean;
  in_trash?: boolean;
  parent?: { type?: string; [field: string]: unknown };
  properties?: Record<string, { type?: string; title?: NotionRichText[] }>;
  toggle?: NotionContent;
  paragraph?: NotionContent;
  to_do?: NotionContent;
  child_page?: { title?: unknown };
}
interface NotionResponse extends NotionObject {
  results?: unknown;
  has_more?: unknown;
  next_cursor?: unknown;
}
interface NotionOptions {
  token?: string;
  parentId?: string;
  resumeParentId?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}
// Range fields straight from a request; validateRange checks them before use.
interface UncheckedRange {
  start?: unknown;
  end?: unknown;
}
interface UncheckedEntry {
  date?: unknown;
  markdown?: unknown;
}
type UncheckedEntries = (UncheckedEntry | null)[];
export interface NotionPage {
  id: string;
  title: string;
  url: string;
}
interface Task extends Entry {
  id: string;
  title: string;
  canonical: string;
  references: string[];
}
interface CanonicalBlock {
  type: string;
  text: string;
  children: CanonicalBlock[];
}
type PublicationTask = Pick<Task, 'id' | 'date' | 'title' | 'markdown'>;
interface PreviewItem extends PublicationTask {
  status: 'new' | 'changed' | 'unchanged';
  matches: string[];
}
interface PublicationPreview {
  previewId: string;
  page: NotionPage;
  items: PreviewItem[];
  existing: PublicationTask[];
  warnings: string[];
}
interface Publication {
  page: NotionPage;
  published: string[];
  skipped: string[];
  complete: boolean;
  failed?: string;
  error?: string;
}
interface PreviewState {
  result: PublicationPreview;
  range: UncheckedRange;
  dates: string[];
  version: string;
  expires: number;
  selection?: string;
  response?: Publication | null;
}
type MarkdownContents = Partial<
  Record<MarkdownBlock['type'], { rich_text: RichText[]; children?: MarkdownBlock[] }>
>;
type HeadingBlock = Extract<MarkdownBlock, { type: 'heading_3' }>;

// The content object named by the block type, e.g. block.paragraph.
const notionContent = (block: NotionObject) =>
  block[block.type] as NotionContent | undefined;
const markdownContent = (block: MarkdownBlock | undefined) =>
  (block as MarkdownContents | undefined)?.[block?.type as MarkdownBlock['type']];

function id(value: unknown): string {
  const compact = typeof value === 'string' ? value.replaceAll('-', '') : '';
  requireValue(
    /^[a-f0-9]{32}$/i.test(compact),
    '노션 페이지 ID를 확인해주세요.',
  );
  return compact.toLowerCase();
}

const text = (parts: NotionRichText[] = []): string =>
  parts.map((part) => part.plain_text ?? part.text?.content ?? '').join('');
const pageTitle = (page: NotionObject): string =>
  text(
    Object.values(page.properties ?? {}).find(
      (property) => property.type === 'title',
    )?.title,
  );

export function createNotion({
  token,
  parentId,
  resumeParentId,
  fetchImpl = fetch,
  now = Date.now,
}: NotionOptions = {}) {
  let publishing = false;
  let confirming = false;
  let creatingResume = false;
  const previews = new Map<string, PreviewState>();
  const resumePreviews = new Map<string, { summaries: (Range & { markdown: string })[]; expires: number }>();
  // Every Notion fetch, retries included; resume reads check their share against a budget.
  let requests = 0;
  const opaque = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
  const validParent = typeof parentId === 'string' &&
    /^[a-f0-9]{32}$/i.test(parentId.replaceAll('-', ''));
  const configured = Boolean(typeof token === 'string' && token.trim() && validParent);

  async function request(
    path: string,
    method = 'GET',
    body?: object,
  ): Promise<NotionResponse> {
    requireValue(
      token,
      '노션 연결을 위해 서버의 NOTION_TOKEN을 설정해주세요.',
      503,
    );
    const send = async () => {
      requests++;
      try {
        return await fetchImpl(`https://api.notion.com/v1${path}`, {
          method,
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
          headers: {
            Authorization: `Bearer ${token}`,
            'Notion-Version': '2026-03-11',
            'Content-Type': 'application/json',
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
      } catch {
        throw Object.assign(
          new Error(
            '노션 응답을 확인하지 못했어요. 다시 시도하면 기존 반영 여부를 먼저 확인합니다.',
          ),
          { status: 502 },
        );
      }
    };
    // Rate-limited reads wait for Notion's Retry-After (at most 60 seconds, 3 times); writes are never retried.
    const retryAfter = (value: Response): number | null => {
      if ((method !== 'GET' && path !== '/search') || ![429, 529].includes(value.status)) return null;
      const header = value.headers.get('retry-after') ?? '';
      return /^\d{1,2}$/.test(header) && Number(header) <= 60 ? Number(header) : null;
    };
    let response = await send();
    for (let attempt = 0; attempt < 3; attempt++) {
      const seconds = retryAfter(response);
      if (seconds === null) break;
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      response = await send();
    }
    const messages: Record<number, string> = {
      401: '노션 연결 토큰을 확인해주세요.',
      403: '노션 페이지 공유와 콘텐츠 읽기·추가 권한을 확인해주세요.',
      404: '노션 페이지에 접근할 수 없어요. 연결에 페이지를 공유해주세요.',
      429: '노션 요청이 많아요. 잠시 후 다시 시도해주세요.',
    };
    requireValue(
      response.ok,
      messages[response.status] ??
        '노션 요청이 실패했어요. 페이지와 연결 설정을 확인해주세요.',
      502,
    );
    try {
      return (await response.json()) as NotionResponse;
    } catch {
      throw Object.assign(new Error('노션 응답 형식을 확인하지 못했어요.'), {
        status: 502,
      });
    }
  }

  async function list(path: string, body?: object): Promise<NotionObject[]> {
    const results: NotionObject[] = [];
    let cursor: string | undefined;
    const seen = new Set<string>();
    for (let page = 0; page < 100; page++) {
      const response = body
        ? await request(path, 'POST', {
            ...body,
            page_size: 100,
            ...(cursor ? { start_cursor: cursor } : {}),
          })
        : await request(
            `${path}?page_size=100${cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : ''}`,
          );
      requireValue(
        Array.isArray(response.results),
        '노션 목록 응답을 확인하지 못했어요.',
        502,
      );
      results.push(...(response.results as NotionObject[]));
      if (!response.has_more) return results;
      requireValue(
        typeof response.next_cursor === 'string' &&
          response.next_cursor.length < 500 &&
          !seen.has(response.next_cursor),
        '노션 목록의 다음 페이지를 확인하지 못했어요.',
        502,
      );
      cursor = response.next_cursor;
      seen.add(cursor);
    }
    throw Object.assign(
      new Error(
        '노션 목록이 너무 커요. 범위가 더 작은 상위 페이지를 지정해주세요.',
      ),
      { status: 502 },
    );
  }

  async function recordMarkers(blocks: NotionObject[]): Promise<Set<string>> {
    const markers = new Set<string>();
    for (const block of blocks) {
      if (block.type !== 'toggle') continue;
      const label = text(block.toggle?.rich_text);
      markers.add(label); // Previously published records keep their marker as the title.
      if (!label.startsWith('업무 · ') || !block.has_children) continue;
      const children = await list(`/blocks/${id(block.id)}/children`);
      for (const child of children)
        if (child.type === 'paragraph')
          markers.add(text(child.paragraph?.rich_text));
    }
    return markers;
  }

  async function belongsToParent(page: NotionObject): Promise<boolean> {
    const root = id(parentId);
    const seen = new Set([id(page.id)]);
    for (let depth = 0; depth < 12; depth++) {
      const parent = page.parent;
      if (parent?.type !== 'page_id' && parent?.type !== 'block_id')
        return false;
      const parentValue = id(parent[parent.type]);
      if (parentValue === root) return true;
      if (seen.has(parentValue)) return false;
      seen.add(parentValue);
      page = await request(
        `/${parent.type === 'page_id' ? 'pages' : 'blocks'}/${parentValue}`,
      );
    }
    return false;
  }

  async function findWeek({ start, end }: UncheckedRange): Promise<NotionPage> {
    validateRange(start, end);
    requireValue(validParent, '서버의 NOTION_PARENT_PAGE_ID에 사용할 노션 상위 페이지 ID를 설정해주세요.', 503);
    // Both are date strings once validateRange returns.
    const title = `${(start as string).replaceAll('-', '.')} ~ ${(end as string).replaceAll('-', '.')}`;
    const pages = await list('/search', {
      query: (start as string).replaceAll('-', '.'),
      filter: { property: 'object', value: 'page' },
    });
    const matches: NotionObject[] = [];
    for (const page of pages) {
      if (
        page.archived ||
        page.in_trash ||
        pageTitle(page).replace(/\s*[~～〜]\s*/g, '~') !==
          title.replaceAll(' ', '')
      )
        continue;
      if (await belongsToParent(page)) matches.push(page);
    }
    requireValue(
      matches.length === 1,
      matches.length
        ? '같은 주차의 페이지가 여러 개예요. 노션에서 중복 페이지를 정리해주세요.'
        : '이 기간의 노션 주간 페이지가 없거나 접근할 수 없어요. 기존 형식의 주차 페이지를 먼저 준비해주세요.',
      409,
    );
    return {
      id: id(matches[0].id),
      title,
      url: `https://www.notion.so/${id(matches[0].id)}`,
    };
  }

  // `page` skips the title search when the week page is already known; `skipMissing` allows absent date headings.
  async function readRecords(
    { start, end }: UncheckedRange,
    dates: string[],
    options: { page?: NotionPage; skipMissing?: boolean } = {},
  ) {
    const page = options.page ?? await findWeek({ start, end });
    const blocks = await list(`/blocks/${page.id}/children`);
    const dateOf = (block: NotionObject): string | null => {
      if (!/^heading_[123]$/.test(block.type)) return null;
      const label = text(notionContent(block)?.rich_text).trim().replaceAll('.', '-');
      return /^\d{4}-\d{2}-\d{2}$/.test(label) ? label : null;
    };
    const headings = (date: string) => blocks.filter((block) => dateOf(block) === date).length;
    for (const date of dates)
      requireValue(
        headings(date) === 1 || (options.skipMissing && headings(date) === 0),
        `${date}: 노션 날짜 제목이 없거나 중복되어 있어요. 기존 초안은 유지됩니다.`,
        409,
      );
    let count = blocks.length;
    let reads = 0;
    let rawSize = 0;
    let redacted = false;
    const version = createHash('sha256').update(page.id);
    const marker = /^업무 기록 · \d{4}-\d{2}-\d{2} · [a-f0-9]{16}$/;
    const supported = new Set([
      'paragraph', 'heading_1', 'heading_2', 'heading_3',
      'bulleted_list_item', 'numbered_list_item', 'to_do', 'toggle', 'quote', 'callout',
    ]);
    async function childrenOf(block: NotionObject): Promise<NotionObject[]> {
      requireValue(++reads <= 300, '노션의 중첩 기록이 너무 많아요. 기존 초안은 유지됩니다.');
      const children = await list(`/blocks/${id(block.id)}/children`);
      count += children.length;
      return children;
    }
    async function linesFrom(
      items: NotionObject[],
      depth = 0,
      indent = 0,
      taskLevel = true,
    ): Promise<string[]> {
      requireValue(depth <= 8 && count <= 1000, '노션 기록의 중첩이나 블록 수가 너무 많아요. 기존 초안은 유지됩니다.');
      const lines: string[] = [];
      for (const block of items) {
        if (block.type === 'divider') continue;
        requireValue(supported.has(block.type), '노션 기록에 지원하지 않는 블록이 있어요. 텍스트·제목·목록·토글만 불러올 수 있으며 기존 초안은 유지됩니다.');
        const raw = text(notionContent(block)?.rich_text).replace(/\r\n?/g, '\n');
        version.update(JSON.stringify([block.id, block.type, raw, block.has_children, block.to_do?.checked]));
        rawSize += raw.length;
        requireValue(rawSize <= 60000, '노션 기록이 너무 커요. 기존 초안은 유지됩니다.');
        if (block.type === 'paragraph' && marker.test(raw.trim())) continue;
        const wrapper = block.type === 'toggle' && (marker.test(raw.trim()) || raw.startsWith('업무 · '));
        const clean = redactSensitiveText(raw).trim();
        redacted ||= clean !== raw.trim();
        const bullet = ['bulleted_list_item', 'numbered_list_item', 'to_do'].includes(block.type);
        const task = taskLevel && block.has_children && (bullet || block.type === 'toggle');
        if (clean && !wrapper) {
          const prefix = /^heading_/.test(block.type) || task ? '### ' : bullet ? '- ' : '';
          const checked = block.type === 'to_do' ? (block.to_do!.checked ? '[완료] ' : '[미완료] ') : '';
          lines.push(`${'  '.repeat(indent)}${prefix}${checked}${clean}`);
        }
        if (block.has_children) {
          const children = await childrenOf(block);
          lines.push(...await linesFrom(children, depth + 1, indent + (bullet && !task ? 1 : 0), false));
        }
      }
      return lines;
    }
    const entries: Entry[] = [];
    const segments: Entry[] = [];
    let size = 0;
    for (const date of dates.filter((value) => headings(value) === 1)) {
      const from = blocks.findIndex((block) => dateOf(block) === date) + 1;
      let to = from;
      while (to < blocks.length && !dateOf(blocks[to])) to++;
      const heading = blocks[from - 1];
      version.update(JSON.stringify([date, heading.id]));
      const children = heading.has_children ? await childrenOf(heading) : [];
      const groups: NotionObject[][] = [];
      let loose: NotionObject[] = [];
      for (const block of [...children, ...blocks.slice(from, to)]) {
        const label = text(block.toggle?.rich_text).trim();
        if (block.type === 'toggle' && (marker.test(label) || label.startsWith('업무 · '))) {
          if (loose.length) groups.push(loose);
          groups.push([block]);
          loose = [];
        } else loose.push(block);
      }
      if (loose.length) groups.push(loose);
      const parts: string[] = [];
      for (const group of groups) {
        const markdown = (await linesFrom(group)).join('\n').trim();
        if (markdown) {
          segments.push({ date, markdown });
          parts.push(markdown);
        }
      }
      const markdown = parts.join('\n');
      if (!markdown) continue;
      markdownBlocks(markdown);
      size += markdown.length;
      requireValue(size <= 30000, '노션 주간 기록은 합계 30,000자까지 불러올 수 있어요. 기존 초안은 유지됩니다.');
      entries.push({ date, markdown });
    }
    return {
      page,
      entries,
      segments,
      version: version.digest('hex'),
      warnings: redacted ? ['민감 정보로 보이는 줄이나 이메일을 제외했어요. 불러온 기록을 확인해주세요.'] : [],
    };
  }

  async function readWeek(range: UncheckedRange) {
    const { version, segments, ...result } = await readRecords(range, validateRange(range.start, range.end));
    requireValue(result.entries.length, '이 기간의 노션에 요약할 업무 기록이 없어요. 기존 초안은 유지됩니다.', 409);
    return result;
  }

  // Week pages titled `YYYY.MM.DD ~ YYYY.MM.DD` in the parent page and up to three levels of toggles or sub-pages below it.
  // The tree is read instead of /search because search results lag and are not a complete inventory.
  const weekTitle = /^(\d{4})\.(\d{2})\.(\d{2})\s*[~～〜]\s*(\d{4})\.(\d{2})\.(\d{2})$/;
  async function findWeeks(since: string, until: string, budget: () => void) {
    const weeks = new Map<string, NotionPage & Range>();
    const visit = async (blockId: string, depth: number): Promise<void> => {
      budget();
      for (const block of await list(`/blocks/${blockId}/children`)) {
        if (block.archived || block.in_trash) continue;
        const title = block.type === 'child_page' && typeof block.child_page?.title === 'string'
          ? block.child_page.title.trim() : '';
        const match = title.match(weekTitle);
        if (match) {
          const start = `${match[1]}-${match[2]}-${match[3]}`;
          const end = `${match[4]}-${match[5]}-${match[6]}`;
          try {
            validateRange(start, end);
          } catch {
            continue;
          }
          if (end < since || start > until) continue;
          requireValue(!weeks.has(`${start}:${end}`),
            `${title}: 같은 주차의 페이지가 여러 개예요. 노션에서 중복 페이지를 정리해주세요.`, 409);
          weeks.set(`${start}:${end}`, { id: id(block.id), title, url: `https://www.notion.so/${id(block.id)}`, start, end });
        } else if (block.has_children && depth < 3) await visit(id(block.id), depth + 1);
      }
    };
    await visit(id(parentId), 0);
    return [...weeks.values()].sort((a, b) => a.start.localeCompare(b.start));
  }

  // Reads the Notion daily records of every week page in the period and freezes them for one resume request.
  async function previewResume({ months }: { months?: unknown }): Promise<ResumePreview> {
    requireValue([1, 3, 6].includes(months as number), '이력서용 요약 기간을 확인해주세요.');
    requireValue(validParent, '서버의 NOTION_PARENT_PAGE_ID에 사용할 노션 상위 페이지 ID를 설정해주세요.', 503);
    const until = kstDate(new Date(now()));
    const since = monthsBefore(until, months as number);
    // ponytail: a fixed request budget (about 3 minutes at Notion's 180 requests/minute), raise it if real periods need more.
    const limit = requests + 600;
    const budget = () => requireValue(requests <= limit,
      '노션 기록이 많아 요청 한도를 넘었어요. 이력서용 요약 기간을 줄여주세요.', 409);
    const summaries: (Range & { markdown: string })[] = [];
    const weeks: ResumePreview['weeks'] = [];
    const emptyWeeks: Range[] = [];
    const warnings = new Set<string>();
    for (const page of await findWeeks(since, until, budget)) {
      budget();
      const range = { start: page.start, end: page.end };
      let records: Awaited<ReturnType<typeof readRecords>>;
      try {
        records = await readRecords(range, validateRange(page.start, page.end), { page, skipMissing: true });
      } catch (error) {
        throw Object.assign(new Error(`${page.title}: ${(error as Error).message}`),
          { status: (error as StatusError).status ?? 502 });
      }
      if (!records.entries.length) {
        emptyWeeks.push(range);
        continue;
      }
      const markdown = records.entries.map((entry) => `## ${entry.date}\n${entry.markdown}`).join('\n\n');
      summaries.push({ ...range, markdown });
      weeks.push({ ...range, days: records.entries.length, characters: markdown.length });
      for (const warning of records.warnings) warnings.add(warning);
    }
    requireValue(summaries.length,
      '선택한 기간에 업무 기록이 있는 노션 주차 페이지가 없어요. 상위 페이지 아래 `YYYY.MM.DD ~ YYYY.MM.DD` 제목의 주차 페이지를 확인해주세요.', 409);
    resumeSources({ summaries }); // Size and count limits fail here, before the paid request.
    for (const [key, value] of resumePreviews) if (value.expires <= now()) resumePreviews.delete(key);
    // The map is not empty while its size is at least 10.
    while (resumePreviews.size >= 10) resumePreviews.delete(resumePreviews.keys().next().value as string);
    const previewId = randomBytes(16).toString('hex');
    resumePreviews.set(previewId, { summaries, expires: now() + 15 * 60 * 1000 });
    return {
      previewId, since, until, weeks, emptyWeeks,
      characters: summaries.reduce((size, summary) => size + summary.markdown.length, 0),
      warnings: [...warnings],
    };
  }

  // The frozen records of a resume preview; reusable until it expires so a retry does not re-read Notion.
  function resumeInput(previewId: unknown) {
    const preview = opaque(previewId) ? resumePreviews.get(previewId) : null;
    requireValue(preview && preview.expires > now(),
      '노션 기록 확인이 만료됐어요. 노션 기록을 다시 확인해주세요.', 409);
    return { summaries: structuredClone(preview.summaries) };
  }

  // Creates the resume summary as a new child page of NOTION_RESUME_PARENT_PAGE_ID; existing pages are never edited.
  async function createResumePage({ markdown }: { markdown?: unknown }): Promise<{ page: NotionPage; created: boolean }> {
    requireValue(typeof resumeParentId === 'string' && /^[a-f0-9]{32}$/i.test(resumeParentId.replaceAll('-', '')),
      '서버의 NOTION_RESUME_PARENT_PAGE_ID에 이력서 페이지를 만들 노션 상위 페이지 ID를 설정해주세요.', 503);
    const invalid = '노션에 만들 이력서용 요약을 확인해주세요. 이력서용 요약을 다시 만든 뒤 시도해주세요.';
    requireValue(typeof markdown === 'string' && markdown.length <= 12000 && !/[\x00-\x09\x0b-\x1f\x7f]/.test(markdown), invalid);
    const [first, ...rows] = markdown.split('\n');
    const title = first.match(/^### (이력서용 요약 · \d{4}\.\d{2}\.\d{2} ~ \d{4}\.\d{2}\.\d{2})$/)?.[1];
    requireValue(title, invalid);
    // Long rows are split into the shared 1,800-character chunks, under Notion's 2,000-character text limit.
    const chunks = (content: string, annotations?: object) =>
      richText(content).map((part) => (annotations ? { ...part, annotations } : part));
    const children = rows.filter((row) => row.trim()).map((row) => {
      const heading = row.match(/^### (.+)$/)?.[1];
      if (heading) return { object: 'block', type: 'heading_3', heading_3: { rich_text: chunks(heading) } };
      const bold = row.match(/^\*\*(.+)\*\*$/)?.[1];
      const code = row.match(/^`(.+)`$/)?.[1];
      return { object: 'block', type: 'paragraph', paragraph: {
        rich_text: bold ? chunks(bold, { bold: true }) : code ? chunks(code, { code: true }) : chunks(row),
      } };
    });
    requireValue(children.length > 0 && children.length <= 100, invalid);
    requireValue(!creatingResume, '이력서 페이지를 만드는 중이에요. 잠시 후 다시 시도해주세요.', 409);
    creatingResume = true;
    const parent = id(resumeParentId);
    const page = (pageId: unknown) => ({ id: id(pageId), title, url: `https://www.notion.so/${id(pageId)}` });
    const existing = async () => (await list(`/blocks/${parent}/children`)).find((block) =>
      block.type === 'child_page' && !block.archived && !block.in_trash && block.child_page?.title === title);
    try {
      const found = await existing();
      if (found) return { page: page(found.id), created: false };
      try {
        const response = await request('/pages', 'POST', {
          parent: { type: 'page_id', page_id: parent },
          properties: { title: { title: richText(title) } },
          children,
        });
        return { page: page(response.id), created: true };
      } catch (error) {
        // ponytail: an uncertain write is checked once by title; a page still missing is reported, never re-sent.
        const written = await existing().catch(() => undefined);
        if (written) return { page: page(written.id), created: true };
        throw error;
      }
    } finally {
      creatingResume = false;
    }
  }

  const normalized = (value: string): string => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
  function tasksFrom(entries: unknown, range: UncheckedRange, existing = false): Task[] {
    const dates = validateRange(range.start, range.end);
    requireValue(Array.isArray(entries) && entries.length > 0 && entries.length <= (existing ? 1000 : 7) &&
      (existing || new Set((entries as UncheckedEntries).map((entry) => entry?.date)).size === entries.length), '반영할 초안을 확인해주세요.');
    const tasks: Task[] = [];
    const seen = new Set<string>();
    for (const entry of entries as UncheckedEntries) {
      requireValue(entry && dates.includes(entry.date as string) && typeof entry.markdown === 'string' && entry.markdown.trim(), '초안 날짜와 내용을 확인해주세요.');
      markdownBlocks(entry.markdown);
      const chunks = entry.markdown.replace(/\r\n?/g, '\n').trim().split(/\n(?=#{1,6}\s+.+)/);
      for (const chunk of chunks) {
        const markdown = chunk.trim();
        const blocks = markdownBlocks(markdown);
        const canonicalBlock = (block: MarkdownBlock): CanonicalBlock => ({
          type: block.type,
          text: text(markdownContent(block)?.rich_text).trim(),
          children: (markdownContent(block)?.children ?? []).map(canonicalBlock),
        });
        const canonical = JSON.stringify(blocks.map(canonicalBlock));
        const key = `${entry.date}\n${canonical}`;
        requireValue(existing || !seen.has(key), '초안에 같은 날짜의 동일 업무가 반복돼요. 중복 내용을 정리해주세요.');
        seen.add(key);
        const label = text(markdownContent(blocks[0])?.rich_text).trim();
        const references = markdown.match(/(?:^|\n)[-*]\s+참고[ \t]*\n((?:[ \t]+[^\n]*(?:\n|$))*)/)?.[1] ?? '';
        // `entry.date` is one of the validated dates above.
        tasks.push({ id: randomBytes(16).toString('hex'), date: entry.date as string,
          title: Array.from(label).slice(0, 100).join(''), markdown, canonical,
          references: references.split('\n').map(line => normalized(line.replace(/^\s*[-*]\s*/, ''))).filter(Boolean) });
      }
    }
    return tasks;
  }

  async function previewPublication({
    start,
    end,
    entries,
  }: UncheckedRange & { entries?: unknown }): Promise<PublicationPreview> {
    const range = { start, end };
    const proposed = tasksFrom(entries, range);
    const dates = [...new Set(proposed.map(item => item.date))].sort();
    const records = await readRecords(range, dates);
    const existing = records.segments.length ? tasksFrom(records.segments, range, true) : [];
    const items = proposed.map((item): PreviewItem => {
      const sameDate = existing.filter(old => old.date === item.date);
      const exact = sameDate.filter(old => old.canonical === item.canonical);
      const similar = sameDate.filter(old => normalized(old.title) === normalized(item.title) ||
        old.references.some(ref => item.references.includes(ref)));
      return { id: item.id, date: item.date, title: item.title, markdown: item.markdown,
        status: exact.length ? 'unchanged' : similar.length ? 'changed' : 'new',
        matches: (exact.length ? exact : similar).map(old => old.id) };
    });
    for (const [key, value] of previews) if (value.expires <= now()) previews.delete(key);
    // The map is not empty while its size is at least 10.
    while (previews.size >= 10) previews.delete(previews.keys().next().value as string);
    const previewId = randomBytes(16).toString('hex');
    const result: PublicationPreview = { previewId, page: records.page, items,
      existing: existing.map(({ id, date, title, markdown }) => ({ id, date, title, markdown })), warnings: records.warnings };
    previews.set(previewId, { result, range, dates, version: records.version, expires: now() + 15 * 60 * 1000 });
    return structuredClone(result);
  }

  async function confirmPublication({
    start,
    end,
    previewId,
    selectedIds,
  }: UncheckedRange & { previewId?: unknown; selectedIds?: unknown }): Promise<Publication> {
    validateRange(start, end);
    const preview = opaque(previewId) ? previews.get(previewId) : null;
    requireValue(preview && preview.expires > now() && preview.range.start === start && preview.range.end === end,
      '반영 전 비교가 만료됐어요. 기존 기록을 다시 비교해주세요.', 409);
    requireValue(Array.isArray(selectedIds) && selectedIds.length > 0 && selectedIds.length <= preview.result.items.length &&
      new Set(selectedIds).size === selectedIds.length && selectedIds.every((value: unknown): value is string => opaque(value) &&
        preview.result.items.some(item => item.id === value && item.status !== 'unchanged')),
      '반영할 새 업무나 수정된 업무를 선택해주세요.');
    const signature = JSON.stringify([...selectedIds].sort());
    if (preview.selection) {
      requireValue(preview.selection === signature && preview.response, '이미 처리한 비교예요. 기존 기록을 다시 비교해주세요.', 409);
      return structuredClone(preview.response);
    }
    requireValue(!publishing && !confirming, '다른 반영 작업이 진행 중이에요. 잠시 후 다시 시도해주세요.', 409);
    confirming = true;
    try {
      const records = await readRecords(preview.range, preview.dates);
      requireValue(records.version === preview.version, '비교 후 노션 기록이 바뀌었어요. 기존 기록을 다시 비교해주세요.', 409);
      const selected = preview.result.items.filter(item => selectedIds.includes(item.id));
      const entries = preview.dates.flatMap(date => {
        const items = selected.filter(item => item.date === date);
        return items.length ? [{ date, markdown: items.map(item => item.markdown).join('\n') }] : [];
      });
      preview.selection = signature;
      preview.response = await publish({ start, end, entries }, records.page.id);
      return structuredClone(preview.response);
    } catch (error) {
      preview.response = null;
      throw error;
    } finally {
      confirming = false;
    }
  }

  async function publish(
    { start, end, entries }: UncheckedRange & { entries?: unknown },
    expectedPageId?: string,
  ): Promise<Publication> {
    const dates = validateRange(start, end);
    requireValue(
      Array.isArray(entries) && entries.length > 0 && entries.length <= 7,
      '반영할 초안을 확인해주세요.',
    );
    requireValue(
      new Set((entries as UncheckedEntries).map((entry) => entry?.date)).size === entries.length,
      '날짜가 중복되어 있어요.',
    );
    const prepared = (entries as UncheckedEntries)
      .map((entry) => {
        requireValue(
          entry &&
            dates.includes(entry.date as string) &&
            typeof entry.markdown === 'string' &&
            entry.markdown.trim(),
          '초안 날짜와 내용을 확인해주세요.',
        );
        const blocks = markdownBlocks(entry.markdown);
        const titles = blocks
          .filter((block): block is HeadingBlock => block.type === 'heading_3')
          .map((block) => text(block.heading_3.rich_text));
        const summary = (
          titles[0] ?? text(markdownContent(blocks[0])?.rich_text)
        ).trim();
        const characters = Array.from(summary);
        const label =
          characters.slice(0, 100).join('') +
          (characters.length > 100 ? '…' : '');
        const fingerprint = createHash('sha256')
          .update(`${entry.date}\n${entry.markdown.trim()}`)
          .digest('hex')
          .slice(0, 16);
        return {
          // `entry.date` is one of the validated dates above.
          date: entry.date as string,
          title: `업무 · ${label}${titles.length > 1 ? ` 외 ${titles.length - 1}개` : ''}`,
          marker: `업무 기록 · ${entry.date} · ${fingerprint}`,
          blocks,
        };
      })
      .sort((a, b) => a.date.localeCompare(b.date));
    requireValue(
      !publishing,
      '다른 반영 작업이 진행 중이에요. 잠시 후 다시 시도해주세요.',
      409,
    );
    publishing = true;
    try {
      const page = await findWeek({ start, end });
      requireValue(!expectedPageId || page.id === expectedPageId, '비교 후 노션 주차 페이지가 바뀌었어요. 기존 기록을 다시 비교해주세요.', 409);
      let existing = await list(`/blocks/${page.id}/children`);
      const targets = prepared.map((entry) => {
        const headings = existing.filter(
          (block) =>
            /^heading_[123]$/.test(block.type) &&
            text(notionContent(block)?.rich_text).trim().replaceAll('.', '-') ===
              entry.date,
        );
        requireValue(
          headings.length === 1,
          `${entry.date}: 날짜 제목이 없거나 중복되어 있어요. 노션 페이지를 확인해주세요.`,
          409,
        );
        return { ...entry, heading: id(headings[0].id) };
      });
      const published: string[] = [];
      const skipped: string[] = [];
      let markers = await recordMarkers(existing);
      const contains = (entry: { marker: string }) => markers.has(entry.marker);
      for (const entry of targets) {
        if (contains(entry)) {
          skipped.push(entry.date);
          continue;
        }
        try {
          const result = await request(`/blocks/${page.id}/children`, 'PATCH', {
            position: {
              type: 'after_block',
              after_block: { id: entry.heading },
            },
            children: [
              {
                object: 'block',
                type: 'toggle',
                toggle: {
                  rich_text: richText(entry.title),
                  children: [
                    ...entry.blocks,
                    {
                      object: 'block',
                      type: 'paragraph',
                      paragraph: {
                        rich_text: richText(entry.marker),
                        color: 'gray',
                      },
                    },
                  ],
                },
              },
            ],
          });
          requireValue(
            Array.isArray(result.results) && result.results.length === 1,
            '노션 반영 결과를 확인하지 못했어요.',
            502,
          );
        } catch (error) {
          try {
            existing = await list(`/blocks/${page.id}/children`);
            markers = await recordMarkers(existing);
          } catch {
            /* Keep uncertain writes retryable; never append twice automatically. */
          }
          if (!contains(entry))
            return {
              page,
              published,
              skipped,
              failed: entry.date,
              error: (error as Error).message,
              complete: false,
            };
        }
        published.push(entry.date);
      }
      return { page, published, skipped, complete: true };
    } finally {
      publishing = false;
    }
  }

  return { configured, findWeek, readWeek, publish, previewPublication, confirmPublication, previewResume, resumeInput, createResumePage };
}
