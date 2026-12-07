import type {
  Range,
  Commit,
  Entry,
  RichText,
  MarkdownBlock,
} from './types.ts';

type BulletBlock = Extract<MarkdownBlock, { type: 'bulleted_list_item' }>;
// Error thrown by requireValue; `status` is the HTTP status the server responds with.
export type StatusError = Error & { status: number };

export const MAX_CONVERSATIONS = 50;
export const MAX_CONVERSATION_SOURCES = MAX_CONVERSATIONS * 7;
// Commits, notes and conversation excerpts together; sized so 50 conversations over 7 days fit.
export const MAX_AI_SOURCES = MAX_CONVERSATION_SOURCES;

// Adds visible ids to the selection up to `max`; `skipped` counts visible ids left out.
export function mergeConversationSelection(
  selected: string[],
  visibleIds: string[],
  max = MAX_CONVERSATIONS,
): { ids: string[]; skipped: number } {
  const add = visibleIds.filter((id) => !selected.includes(id));
  const room = Math.max(0, max - selected.length);
  return { ids: [...selected, ...add.slice(0, room)], skipped: Math.max(0, add.length - room) };
}

export function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function kstDate(value: Date | string = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(value));
}

// ponytail: setUTCMonth rolls day 29-31 forward a few days (03.31 - 1 month = 03.03); fine for a lookback window.
export const monthsBefore = (date: string, months: number) => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCMonth(value.getUTCMonth() - months);
  return value.toISOString().slice(0, 10);
};

export function weekRange(now = new Date()): Range {
  const today = kstDate(now);
  const day = new Date(`${today}T12:00:00Z`).getUTCDay();
  const start = shiftDate(today, -(day + 6) % 7);
  return { start, end: shiftDate(start, 4) };
}

export function requireValue(
  condition: unknown,
  message: string,
  status = 400,
): asserts condition {
  if (!condition) throw Object.assign(new Error(message), { status });
}

// Accepts untrusted values; returns the dates once both are valid.
export function validateRange(start: unknown, end: unknown): string[] {
  for (const date of [start, end]) {
    requireValue(
      typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date),
      '날짜 형식을 확인해주세요.',
    );
    const parsed = new Date(`${date}T12:00:00Z`);
    requireValue(
      !Number.isNaN(parsed.valueOf()) &&
        parsed.toISOString().slice(0, 10) === date,
      '존재하지 않는 날짜예요.',
    );
  }
  // Both values are date strings after the loop above.
  const span =
    (new Date(end as string).getTime() - new Date(start as string).getTime()) /
    86400000;
  requireValue(
    span >= 0 && span <= 6,
    '기간은 시작일부터 최대 7일로 선택해주세요.',
  );
  return Array.from({ length: span + 1 }, (_, index) =>
    shiftDate(start as string, index),
  );
}

export function generateEntries(
  commits: Commit[],
  notes: Record<string, string>,
): Entry[] {
  const dates = [
    ...new Set([
      ...commits.map((c) => c.date),
      ...Object.keys(notes).filter((date) => notes[date]?.trim()),
    ]),
  ].sort();
  return dates.map((date) => {
    const daily = commits.filter((c) => c.date === date);
    const sections = [...new Set(daily.map((c) => c.repository))]
      .sort()
      .map((repository) => {
        const lines = daily
          .filter((c) => c.repository === repository)
          .map((c) => `- ${c.subject} (${c.hash.slice(0, 7)})`);
        return `### ${repository}\n${lines.join('\n')}`;
      });
    if (notes[date]?.trim())
      sections.push(`### 작업 메모\n${notes[date].trim()}`);
    return { date, markdown: sections.join('\n\n') };
  });
}

export function toMarkdown(entries: Entry[]): string {
  return entries
    .filter((entry) => entry.markdown.trim())
    .map(
      (entry) =>
        `## ${entry.date.replaceAll('-', '.')}\n\n${entry.markdown.trim()}`,
    )
    .join('\n\n');
}

export function writeDraft(
  storage: { setItem(key: string, value: string): void } | undefined,
  cache: Map<string, string>,
  key: string,
  content: string,
): boolean {
  cache.set(key, content);
  try {
    // An undefined storage throws here and reports the draft as unsaved.
    storage!.setItem(key, content);
    cache.delete(key);
    return true;
  } catch {
    return false;
  }
}

export function readDraft(
  storage: { getItem(key: string): string | null } | undefined,
  cache: Map<string, string>,
  key: string,
): string | null {
  return cache.get(key) ?? storage?.getItem(key) ?? null;
}

export function richText(text: string): RichText[] {
  return Array.from({ length: Math.ceil(text.length / 1800) }, (_, i) => ({
    type: 'text',
    text: { content: text.slice(i * 1800, (i + 1) * 1800) },
  }));
}

export const MAX_RESUME_MARKDOWN = 50000;

export function markdownBlocks(markdown: unknown, maxLength = 12000): MarkdownBlock[] {
  requireValue(
    typeof markdown === 'string' && markdown.length <= maxLength,
    maxLength === 12000
      ? '하루 초안은 12,000자까지 반영할 수 있어요.'
      : `내용은 ${maxLength.toLocaleString('ko-KR')}자까지 반영할 수 있어요.`,
  );
  const blocks: MarkdownBlock[] = [];
  let parentBullet: BulletBlock | undefined;
  for (const line of markdown.split('\n').filter((line) => line.trim())) {
    const heading = line.match(/^#{1,6}\s+(.+)$/);
    const bullet = line.match(/^(\s*)[-*]\s+(.+)$/);
    const type = heading
      ? 'heading_3'
      : bullet
        ? 'bulleted_list_item'
        : 'paragraph';
    // The computed key always matches `type`, which TypeScript cannot infer.
    const block = {
      object: 'block',
      type,
      [type]: { rich_text: richText(heading?.[1] ?? bullet?.[2] ?? line) },
    } as MarkdownBlock;
    if (bullet?.[1] && parentBullet) {
      (parentBullet.bulleted_list_item.children ??= []).push(block);
    } else {
      blocks.push(block);
      // A bullet line without a heading always builds a bulleted_list_item block.
      parentBullet = bullet ? (block as BulletBlock) : undefined;
    }
  }
  requireValue(
    blocks.length <= 90 &&
      blocks.every(
        (b) =>
          ((b as Partial<BulletBlock>).bulleted_list_item?.children?.length ??
            0) <= 90,
      ),
    '초안의 줄 수가 많아요. 하루 90개 항목 이하로 줄여주세요.',
  );
  return blocks;
}
