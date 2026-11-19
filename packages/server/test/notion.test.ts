import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createNotion } from '../src/notion.ts';
import type { StatusError } from '@weekly-worklog/shared';

const parentId = '1'.repeat(32);
const pageId = '2'.repeat(32);
const title = '2026.11.02 ~ 2026.11.06';
// Notion block fixtures: the content object sits under the key named by `type`.
interface BlockContent {
  [field: string]: unknown;
  rich_text: { plain_text?: string; text: { content: string } }[];
  children?: FixtureBlock[];
}
interface FixtureBlock {
  [field: string]: unknown;
  id?: string;
  type: string;
  has_children?: boolean;
  paragraph?: BlockContent;
  toggle?: BlockContent;
}
interface FixtureOptions {
  failDate?: string;
  nested?: boolean;
  noHeading?: boolean;
  ambiguous?: boolean;
  wrongParent?: boolean;
  loseResponse?: boolean;
  failRecordReads?: boolean;
  weekBlocks?: FixtureBlock[];
  nestedBlocks?: Map<string | undefined, FixtureBlock[]>;
  now?: () => number;
}
// Read-only view of a block the server wrote: every content key the tests read is typed as present.
type WrittenContent = {
  rich_text: { text: { content: string } }[];
  children: WrittenBlock[];
  color: string;
};
type WrittenBlock = {
  type: string;
  toggle: WrittenContent;
  paragraph: WrittenContent;
  heading_3: WrittenContent;
  bulleted_list_item: WrittenContent;
};
// A captured block-append request body.
interface NotionWrite {
  position: { type: string; after_block: { id: string } };
  children: WrittenBlock[];
}

const paragraph = (type: string, text: string, id?: string): FixtureBlock => ({
  id,
  type,
  [type]: { rich_text: [{ plain_text: text, text: { content: text } }] },
});
const data = {
  start: '2026-11-02',
  end: '2026-11-06',
  entries: [{ date: '2026-11-02', markdown: '### api\n- Fix parsing' }],
};

function fixture({
  failDate,
  nested = false,
  noHeading = false,
  ambiguous = false,
  wrongParent = false,
  loseResponse = false,
  failRecordReads = false,
  weekBlocks,
  nestedBlocks = new Map<string | undefined, FixtureBlock[]>(),
  now,
}: FixtureOptions = {}) {
  const blocks: FixtureBlock[] = weekBlocks ?? (noHeading
    ? []
    : [
        paragraph('heading_2', '2026.11.02', '3'.repeat(32)),
        paragraph('paragraph', '기존 수기 기록', '4'.repeat(32)),
        paragraph('heading_2', '2026.11.03', '5'.repeat(32)),
      ]);
  const writes: NotionWrite[] = [];
  const calls: { url: string; method: string | undefined }[] = [];
  // Looked up with ids parsed from request paths, which may be missing.
  const children = new Map<string | undefined, FixtureBlock[]>(nestedBlocks);
  let childCounter = 1000;
  const storedChild = (block: FixtureBlock): FixtureBlock => {
    const blockId = (++childCounter).toString(16).padStart(32, '0');
    const { children: nested, ...content } = block[block.type] as BlockContent;
    if (nested?.length) children.set(blockId, nested.map(storedChild));
    return { ...block, id: blockId, has_children: Boolean(nested?.length), [block.type]: content };
  };
  const fetchImpl: typeof fetch = async (url, options) => {
    calls.push({ url: String(url), method: options!.method });
    assert.match(String(url), /^https:\/\/api\.notion\.com\/v1\//);
    assert.equal((options!.headers as Record<string, string>)['Notion-Version'], '2026-03-11');
    const path = new URL(url as string).pathname;
    let body: unknown;
    if (path === '/v1/search') {
      const page = {
        id: pageId,
        properties: {
          title: { type: 'title', title: [{ plain_text: title }] },
        },
        parent: {
          type: 'page_id',
          page_id: wrongParent
            ? '9'.repeat(32)
            : nested
              ? '6'.repeat(32)
              : parentId,
        },
      };
      body = {
        results: ambiguous ? [page, { ...page, id: '7'.repeat(32) }] : [page],
        has_more: false,
      };
    } else if (path.startsWith('/v1/pages/')) {
      body = {
        parent: {
          type: 'page_id',
          page_id: nested ? parentId : '8'.repeat(32),
        },
      };
    } else if (options!.method === 'PATCH') {
      const payload = JSON.parse(options!.body as string) as NotionWrite;
      assert.equal(payload.position.type, 'after_block');
      const after = payload.position.after_block.id;
      if (failDate === '2026-11-03' && after === '5'.repeat(32))
        return new Response('{}', { status: 403 });
      writes.push(payload);
      for (const block of payload.children) {
        const blockId = (10 + writes.length).toString(16).padStart(32, '0');
        children.set(blockId, block.toggle.children.map(storedChild));
        const { children: _, ...toggle } = block.toggle;
        const position = blocks.findIndex((item) => item.id === after);
        assert(position >= 0);
        blocks.splice(position + 1, 0, { ...block, id: blockId, has_children: true, toggle });
      }
      if (loseResponse) throw new TypeError('network lost');
      body = { results: payload.children };
    } else {
      const blockId = path.match(/^\/v1\/blocks\/([a-f0-9]{32})\/children$/)?.[1];
      if (children.has(blockId) && failRecordReads)
        return new Response('{}', { status: 403 });
      if (children.has(blockId))
        return Response.json({ results: children.get(blockId), has_more: false });
      const cursor = new URL(url as string).searchParams.get('start_cursor');
      body = cursor
        ? { results: blocks.slice(1), has_more: false }
        : { results: blocks.slice(0, 1), has_more: true, next_cursor: 'next' };
    }
    return Response.json(body);
  };
  return {
    notion: createNotion({ token: 'fixture-token', parentId, fetchImpl, ...(now ? { now } : {}) }),
    writes,
    blocks,
    calls,
  };
}

test('finds nested weekly page, paginates blocks, preserves existing content and deduplicates', async () => {
  const { notion, writes, blocks } = fixture({ nested: true });
  const first = await notion.publish(data);
  assert.deepEqual(first.published, ['2026-11-02']);
  assert.equal(first.complete, true);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].position.after_block.id, '3'.repeat(32));
  assert.equal(blocks.find(block => block.id === '4'.repeat(32))!.paragraph!.rich_text[0].text.content, '기존 수기 기록');
  const second = await notion.publish(data);
  assert.deepEqual(second.skipped, ['2026-11-02']);
  assert.equal(writes.length, 1);
});

test('publication review compares tasks rather than whole days and writes only the approved new task', async () => {
  const { notion, writes } = fixture();
  await notion.publish(data);
  const input = { ...data, entries: [{ date: data.start, markdown: data.entries[0].markdown.replace('###', '#') + '\r\n\r\n## web\r\n* Update form' }] };
  const plan = await notion.previewPublication(input);
  assert.deepEqual(plan.items.map(item => item.status), ['unchanged', 'new']);
  assert.equal(writes.length, 1);
  const selection = { start: data.start, end: data.end, previewId: plan.previewId, selectedIds: [plan.items[1].id] };
  assert.equal((await notion.confirmPublication(selection)).complete, true);
  assert.equal(writes.length, 2);
  const added = JSON.stringify(writes[1]);
  assert.match(added, /Update form/);
  assert.doesNotMatch(added, /Fix parsing/);
  assert.equal((await notion.confirmPublication(selection)).complete, true);
  assert.equal(writes.length, 2);
  const imported = await notion.previewPublication({ ...data, entries: [{ date: data.start, markdown: '### web\n- Update form\n### api\n- Fix parsing' }] });
  assert(imported.items.every(item => item.status === 'unchanged'));
});

test('changed tasks require explicit selection, show existing content and cannot use forged or stale approval', async () => {
  const { notion, writes, blocks } = fixture();
  await notion.publish(data);
  const plan = await notion.previewPublication({ ...data, entries: [{ date: data.start, markdown: '### api\n- Improve parsing' }] });
  assert.equal(plan.items[0].status, 'changed');
  assert.match(plan.existing[0].markdown, /기존 수기 기록|Fix parsing/);
  assert(plan.items[0].matches.length > 0);
  const selection = { start: data.start, end: data.end, previewId: plan.previewId, selectedIds: [plan.items[0].id] };
  for (const change of [
    { previewId: 'f'.repeat(32) }, { selectedIds: [] }, { selectedIds: ['f'.repeat(32)] },
    { selectedIds: [plan.items[0].id, plan.items[0].id] }, { start: '2026-11-03' },
  ]) await assert.rejects(() => notion.confirmPublication({ ...selection, ...change }));
  assert.equal(writes.length, 1);
  blocks.splice(1, 0, paragraph('paragraph', '외부에서 추가된 내용', 'a'.repeat(32)));
  await assert.rejects(() => notion.confirmPublication(selection), (error: StatusError) => error.status === 409);
  assert.equal(writes.length, 1);
});

test('review preserves structured task sections and ignores title or reference overlap across dates', async () => {
  const { notion, writes } = fixture();
  const markdown = '### 입력 처리\n- 이슈\n  - 빈 입력 오류\n- 해결\n  - 입력 검사 보완\n- 참고\n  - api · aaaaaaa';
  await notion.publish({ ...data, entries: [{ date: data.start, markdown }] });
  const exact = await notion.previewPublication({ ...data, entries: [{ date: data.start, markdown }] });
  assert.equal(exact.items.length, 1);
  assert.equal(exact.items[0].status, 'unchanged');
  const renamed = await notion.previewPublication({ ...data, entries: [{ date: data.start, markdown: markdown.replace('입력 처리', '오류 안내 보완') }] });
  assert.equal(renamed.items[0].status, 'changed');
  const differentDate = await notion.previewPublication({ ...data, entries: [{ date: '2026-11-03', markdown }] });
  assert.equal(differentDate.items[0].status, 'new');
  // The forged `entries` field is outside the parameter type on purpose.
  const edited = await notion.confirmPublication({ ...data, previewId: renamed.previewId, selectedIds: [renamed.items[0].id], entries: [{ date: data.start, markdown: 'forged text' }] } as Parameters<typeof notion.confirmPublication>[0]);
  assert.equal(edited.complete, true);
  assert.doesNotMatch(JSON.stringify(writes.at(-1)), /forged text/);
  assert.match(JSON.stringify(writes.at(-1)), /오류 안내 보완/);
});

test('unchanged tasks cannot be selected and approval expires without a write', async () => {
  let time = 0;
  const f = fixture();
  await f.notion.publish(data);
  const same = await f.notion.previewPublication(data);
  await assert.rejects(() => f.notion.confirmPublication({ ...data, previewId: same.previewId, selectedIds: [same.items[0].id] }));
  assert.equal(f.writes.length, 1);
  const expiry = fixture({ now: () => time });
  const plan = await expiry.notion.previewPublication(data);
  time += 16 * 60 * 1000;
  await assert.rejects(() => expiry.notion.confirmPublication({ ...data, previewId: plan.previewId, selectedIds: [plan.items[0].id] }), (error: StatusError) => error.status === 409);
  assert.equal(expiry.writes.length, 0);
});

test('reviewed partial results are cached and a fresh comparison excludes successful tasks', async () => {
  const { notion, writes } = fixture({ failDate: '2026-11-03' });
  const input = { ...data, entries: [...data.entries, { date: '2026-11-03', markdown: '### 후속 작업\n- 다음 작업' }] };
  const plan = await notion.previewPublication(input);
  const selection = { ...data, previewId: plan.previewId, selectedIds: plan.items.map(item => item.id) };
  const result = await notion.confirmPublication(selection);
  assert.equal(result.complete, false);
  assert.deepEqual(result.published, [data.start]);
  assert.deepEqual(await notion.confirmPublication(selection), result);
  assert.equal(writes.length, 1);
  const retry = await notion.previewPublication(input);
  assert.deepEqual(retry.items.map(item => item.status), ['unchanged', 'new']);
});

test('concurrent reviewed writes are rejected and preview caches stay bounded', async () => {
  const { notion, writes } = fixture();
  const plan = await notion.previewPublication(data);
  const selection = { ...data, previewId: plan.previewId, selectedIds: [plan.items[0].id] };
  const results = await Promise.allSettled([notion.confirmPublication(selection), notion.confirmPublication(selection)]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter(result => result.status === 'rejected' && result.reason.status === 409).length, 1);
  assert.equal(writes.length, 1);
  const oldest = await notion.previewPublication(data);
  for (let index = 0; index < 10; index++) await notion.previewPublication(data);
  await assert.rejects(() => notion.confirmPublication({ ...data, previewId: oldest.previewId, selectedIds: [oldest.items[0].id] }), (error: StatusError) => error.status === 409);
});

test('published toggles show task titles while keeping the duplicate marker inside the record', async () => {
  const { notion, writes } = fixture();
  const payload = { ...data, entries: [{ date: data.start, markdown:
    '### OCR 인증·로그 처리 보완\n- 해결\n  - 오류 기록을 보완함.\n\n### 문서 갱신\n- 안내 내용을 정리함.' }] };
  await notion.publish(payload);
  const toggle = writes[0].children[0].toggle;
  assert.equal(toggle.rich_text[0].text.content, '업무 · OCR 인증·로그 처리 보완 외 1개');
  assert.equal(toggle.children[0].heading_3.rich_text[0].text.content, 'OCR 인증·로그 처리 보완');
  assert.equal(toggle.children[1].bulleted_list_item.children[0].bulleted_list_item.rich_text[0].text.content, '오류 기록을 보완함.');
  const footer = toggle.children.at(-1)!.paragraph;
  assert.match(footer.rich_text[0].text.content, /^업무 기록 · 2026-11-02 · [a-f0-9]{16}$/);
  assert.equal(footer.color, 'gray');
  assert.deepEqual((await notion.publish(payload)).skipped, [data.start]);
  assert.equal(writes.length, 1);
});

test('previous fingerprint titles still prevent duplicate publication', async () => {
  const { notion, writes, blocks } = fixture();
  const fingerprint = createHash('sha256')
    .update(`${data.start}\n${data.entries[0].markdown.trim()}`)
    .digest('hex').slice(0, 16);
  blocks.push(paragraph('toggle', `업무 기록 · ${data.start} · ${fingerprint}`, '8'.repeat(32)));
  assert.deepEqual((await notion.publish(data)).skipped, [data.start]);
  assert.equal(writes.length, 0);
});

test('plain drafts get readable bounded labels and edited content remains a separate record', async () => {
  const { notion, writes } = fixture();
  await notion.publish({ ...data, entries: [{ date: data.start, markdown: '- 인증 처리 보완' }] });
  assert.equal(writes[0].children[0].toggle.rich_text[0].text.content, '업무 · 인증 처리 보완');
  await notion.publish({ ...data, entries: [{ date: data.start, markdown: `### ${'제'.repeat(200)}` }] });
  const label = writes[1].children[0].toggle.rich_text[0].text.content;
  assert(label.length <= 130);
  assert(label.endsWith('…'));
  assert.equal(writes.length, 2);
});

test('a duplicate-check read failure prevents any additional publication', async () => {
  const { notion, writes } = fixture({ failRecordReads: true });
  assert.equal((await notion.publish(data)).complete, true);
  await assert.rejects(() => notion.publish(data), /권한/);
  assert.equal(writes.length, 1);
});

test('the record footer preserves the maximum supported number of body blocks', async () => {
  const { notion, writes } = fixture();
  const markdown = Array.from({ length: 90 }, (_, index) => `- 작업 ${index + 1}`).join('\n');
  await notion.publish({ ...data, entries: [{ date: data.start, markdown }] });
  const children = writes[0].children[0].toggle.children;
  assert.equal(children.length, 91);
  assert.equal(children[89].bulleted_list_item.rich_text[0].text.content, '작업 90');
  assert.match(children[90].paragraph.rich_text[0].text.content, /^업무 기록 · /);
});

test('rejects missing headings, duplicate pages and pages outside allowed parent before writing', async () => {
  for (const options of [
    { noHeading: true },
    { ambiguous: true },
    { wrongParent: true },
  ]) {
    const { notion, writes } = fixture(options);
    await assert.rejects(() => notion.publish(data));
    assert.equal(writes.length, 0);
  }
});

test('partial failure preserves successful dates and retry skips them', async () => {
  const { notion, writes } = fixture({ failDate: '2026-11-03' });
  const payload = {
    ...data,
    entries: [...data.entries, { date: '2026-11-03', markdown: '- second' }],
  };
  const result = await notion.publish(payload);
  assert.equal(result.complete, false);
  assert.deepEqual(result.published, ['2026-11-02']);
  assert.equal(result.failed, '2026-11-03');
  const retry = await notion.publish(payload);
  assert.deepEqual(retry.skipped, ['2026-11-02']);
  assert.equal(writes.length, 1);
});

test('reconciles a lost append response without duplicating a write', async () => {
  const { notion, writes } = fixture({ loseResponse: true });
  assert.equal((await notion.publish(data)).complete, true);
  assert.equal(writes.length, 1);
});

test('validates every entry before any external writes', async () => {
  const { notion, writes } = fixture();
  for (const entries of [
    [],
    [{ date: '2026-11-09', markdown: 'out of range' }],
    [{ date: data.start, markdown: 'x'.repeat(12001) }],
    [...data.entries, ...data.entries],
  ]) {
    await assert.rejects(() => notion.publish({ ...data, entries }));
    assert.equal(writes.length, 0);
  }
});

test('missing credentials and upstream errors do not leak secrets or response bodies', async () => {
  await assert.rejects(
    () => createNotion({ parentId }).findWeek(data),
    /NOTION_TOKEN/,
  );
  const notion = createNotion({
    token: 'private-test-token',
    parentId,
    fetchImpl: async () =>
      new Response('private-test-token secret-upstream', { status: 401 }),
  });
  await assert.rejects(
    () => notion.findWeek(data),
    (error: StatusError) => !/private-test-token|secret-upstream/.test(error.message),
  );
});

test('Notion requires an explicit valid parent page before any external lookup', async () => {
  let calls = 0;
  for (const parentId of [undefined, '', 'invalid', 'https://example.invalid/page']) {
    const notion = createNotion({
      token: 'fixture-token', parentId,
      fetchImpl: async () => { calls++; throw Error('must not call'); },
    });
    await assert.rejects(() => notion.findWeek(data), (error: StatusError) =>
      error.status === 503 && /NOTION_PARENT_PAGE_ID/.test(error.message));
  }
  assert.equal(calls, 0);
});

const weekHeadings = () => Array.from({ length: 5 }, (_, index) =>
  paragraph('heading_2', `2026.11.0${index + 2}`, (30 + index).toString(16).padStart(32, '0')));
const childId = 'c'.repeat(32);

test('reads dated historical lists and app toggles without writing or including record markers', async () => {
  const headings = weekHeadings();
  const work = { ...paragraph('bulleted_list_item', '검수 접수 중복 방지', childId), has_children: true };
  const sectionId = 'd'.repeat(32);
  const toggleId = 'e'.repeat(32);
  const { notion, writes, calls } = fixture({
    weekBlocks: [headings[0], work, headings[1], {
      ...paragraph('toggle', '업무 기록 · 2026-11-03 · abcdef1234567890', toggleId), has_children: true,
    }, ...headings.slice(2)],
    nestedBlocks: new Map([
      [childId, [{ ...paragraph('bulleted_list_item', '검증', sectionId), has_children: true }]],
      [sectionId, [paragraph('bulleted_list_item', '테스트 22개 통과, 외부 배포 미수행')]],
      [toggleId, [paragraph('heading_3', '오류 처리 보완'), paragraph('paragraph', '업무 기록 · 2026-11-03 · abcdef1234567890'), paragraph('paragraph', 'API_KEY=fixture-private-value')]],
    ]),
  });
  const result = await notion.readWeek(data);
  assert.equal(result.page.id, pageId);
  assert.equal(result.entries.length, 2);
  assert.equal(result.entries[0].markdown, '### 검수 접수 중복 방지\n- 검증\n  - 테스트 22개 통과, 외부 배포 미수행');
  assert.match(result.entries[1].markdown, /오류 처리 보완/);
  assert.doesNotMatch(JSON.stringify(result), /abcdef1234567890|fixture-private-value/);
  assert.equal(result.warnings.length, 1);
  assert.equal(writes.length, 0);
  assert(calls.every(call => call.method === 'GET' || call.url.endsWith('/search')));
});

test('reads new titled records through their actual body and omits their metadata footer', async () => {
  const other = fixture({ weekBlocks: weekHeadings() });
  await other.notion.publish(data);
  const result = await other.notion.readWeek(data);
  assert.deepEqual(result.entries, data.entries);
  assert.deepEqual(result.warnings, []);
});

test('Notion import rejects missing or duplicate dates, unsupported blocks and inaccessible children', async () => {
  const headings = weekHeadings();
  for (const options of [
    { weekBlocks: headings.slice(1) },
    { weekBlocks: [...headings, headings[0]] },
    { weekBlocks: headings, wrongParent: true },
    { weekBlocks: headings, ambiguous: true },
    { weekBlocks: [headings[0], { type: 'image', image: {} }, ...headings.slice(1)] },
    { weekBlocks: [headings[0], { ...paragraph('toggle', '본문', childId), has_children: true }, ...headings.slice(1)], nestedBlocks: new Map([[childId, [paragraph('paragraph', '기록')]]]), failRecordReads: true },
    { weekBlocks: headings },
  ]) {
    const { notion, writes } = fixture(options);
    await assert.rejects(() => notion.readWeek(data));
    assert.equal(writes.length, 0);
  }
});

test('Notion import enforces depth, count and text bounds without returning partial notes', async () => {
  const headings = weekHeadings();
  const loop = { ...paragraph('toggle', '중첩', childId), has_children: true };
  for (const options of [
    { weekBlocks: [headings[0], paragraph('paragraph', '가'.repeat(12001)), ...headings.slice(1)] },
    { weekBlocks: headings.flatMap(heading => [heading, paragraph('paragraph', '가'.repeat(7000))]) },
    { weekBlocks: [headings[0], ...Array.from({ length: 1001 }, () => paragraph('paragraph', '작업')), ...headings.slice(1)] },
    { weekBlocks: [headings[0], loop, ...headings.slice(1)], nestedBlocks: new Map([[childId, [loop]]]) },
  ]) {
    const { notion } = fixture(options);
    await assert.rejects(() => notion.readWeek(data));
  }
});

test('reads work nested inside toggleable date headings before following sibling notes', async () => {
  const headings = weekHeadings();
  headings[0].has_children = true;
  const { notion } = fixture({
    weekBlocks: [headings[0], paragraph('paragraph', '날짜 아래 바깥 메모'), ...headings.slice(1)],
    nestedBlocks: new Map([[headings[0].id, [paragraph('paragraph', '날짜 안에 보관한 업무')]]]),
  });
  const result = await notion.readWeek(data);
  assert.equal(result.entries[0].markdown, '날짜 안에 보관한 업무\n날짜 아래 바깥 메모');
});
