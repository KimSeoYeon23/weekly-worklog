import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/data.ts', import.meta.url))],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
});
const {
  api,
  parseDraft,
  parseBootstrap,
  parseCollection,
  parsePageResponse,
  parsePublication,
  parsePublicationPreview,
  parseGeneratedDraft,
  parseGeneratedSummary,
  parseStoredSummary,
  summaryIsStale,
  parseConversations,
  parseConversationPreview,
  parseNotionEntries,
} = (await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`
)) as typeof import('../src/data.ts');
const range = { start: '2026-11-02', end: '2026-11-06' };

test('AI API calls can outlast three minutes while ordinary requests retain their shorter deadline', async (t) => {
  let deadline: number | undefined;
  let controller: AbortController | undefined;
  t.mock.method(AbortSignal, 'timeout', (delay: number) => {
    deadline = delay;
    controller = new AbortController();
    return controller.signal;
  });
  t.mock.method(globalThis, 'fetch', async (path: string, options: RequestInit) => {
    const elapsed = path === '/api/collect' ? 179000 : 200000;
    if (deadline! <= elapsed) controller!.abort(new DOMException('fixture-timeout', 'TimeoutError'));
    options.signal!.throwIfAborted();
    assert.equal(options.credentials, 'same-origin');
    return Response.json({ complete: true });
  });
  for (const path of ['/api/generate', '/api/summarize'])
    assert.deepEqual(await api(path, {}), { complete: true });
  assert.deepEqual(await api('/api/collect', {}), { complete: true });
  assert.equal(deadline, 180000);
});
const commit = {
  date: range.start,
  repository: 'api',
  subject: 'Fix parsing',
  hash: 'a'.repeat(40),
};
const diagnostics = [
  {
    repository: 'api',
    status: 'ok',
    totalInPeriod: 2,
    collected: 1,
    latestCommitDate: null,
  },
];
const saved = {
  selected: ['api'],
  commits: [commit],
  notes: { [range.start]: '검증 메모' },
  entries: [{ date: range.start, markdown: '- 기존 초안' }],
  edited: true,
};
const page = {
  id: '2'.repeat(32),
  title: '2026.11.02 ~ 2026.11.06',
  url: 'https://www.notion.so/' + '2'.repeat(32),
};

test('React data boundary preserves valid v1 drafts without requiring new fields', () => {
  assert.deepEqual(parseDraft(JSON.stringify(saved), range), saved);
  for (const invalid of [
    { ...saved, entries: [...saved.entries, ...saved.entries] },
    { ...saved, notes: { '2026-11-09': 'outside' } },
    { ...saved, commits: [{ ...commit, hash: 'invalid' }] },
  ]) {
    assert.throws(() => parseDraft(JSON.stringify(invalid), range));
  }
});

test('Notion imports validate dates, size, warnings and page URLs before replacing a draft', () => {
  const result = { page, entries: saved.entries, warnings: [] };
  assert.deepEqual(parseNotionEntries(result, range), result);
  for (const change of [
    { page: { ...page, url: 'https://evil.invalid/' } },
    { entries: [] },
    { entries: [...saved.entries, ...saved.entries] },
    { entries: [{ date: '2026-11-09', markdown: 'outside' }] },
    { entries: [{ date: range.start, markdown: ' ' }] },
    { entries: [{ date: range.start, markdown: 'x'.repeat(12001) }] },
    { entries: Array.from({ length: 5 }, (_, index) => ({ date: `2026-11-0${index + 2}`, markdown: 'x'.repeat(7000) })) },
    { warnings: 'invalid' },
    { warnings: ['x'.repeat(1001)] },
  ]) assert.throws(() => parseNotionEntries({ ...result, ...change }, range));
});

test('AI draft responses require valid dates, complete entries and bounded task counts', () => {
  const result = { entries: saved.entries, taskCount: 1, model: 'gpt-5-mini' };
  assert.deepEqual(parseGeneratedDraft(result, range), result);
  for (const change of [
    { entries: [] },
    { taskCount: 0 },
    { taskCount: 41 },
    { model: '' },
    { entries: [{ date: '2026-11-09', markdown: 'outside' }] },
    { entries: [{ date: range.start, markdown: '' }] },
    { entries: [...saved.entries, ...saved.entries] },
  ]) {
    assert.throws(() => parseGeneratedDraft({ ...result, ...change }, range));
  }
});

test('publication previews validate selectable statuses, matches, dates and bounded opaque references', () => {
  const old = { id: 'a'.repeat(32), date: range.start, title: '기존 업무', markdown: '### 기존 업무\n- 기존 내용' };
  const candidate = { id: 'b'.repeat(32), date: range.start, title: '수정 업무', markdown: '### 수정 업무\n- 변경 내용', status: 'changed', matches: [old.id] };
  const plan = { previewId: 'c'.repeat(32), page, items: [candidate], existing: [old], warnings: [] };
  assert.deepEqual(parsePublicationPreview(plan, range), plan);
  for (const change of [
    { previewId: '../invalid' }, { items: [] }, { items: [candidate, candidate] },
    { items: [{ ...candidate, status: 'unknown' }] },
    { items: [{ ...candidate, matches: ['d'.repeat(32)] }] },
    { items: [{ ...candidate, matches: [old.id, old.id] }] },
    { items: [{ ...candidate, status: 'new' }] },
    { items: [{ ...candidate, status: 'unchanged', matches: [] }] },
    { items: [{ ...candidate, date: '2026-11-09' }] },
    { existing: [{ ...old, date: '2026-11-03' }] },
    { page: { ...page, url: 'https://evil.invalid/' } },
    { warnings: ['x'.repeat(1001)] },
  ]) assert.throws(() => parsePublicationPreview({ ...plan, ...change }, range));
});

test('typed API boundary rejects malformed collections and untrusted Notion URLs', () => {
  assert.deepEqual(
    parseCollection({ commits: [commit], warnings: [], diagnostics }, range)
      .commits,
    [commit],
  );
  assert.throws(() =>
    parseBootstrap({
      repositories: 'wrong',
      rootLabel: 'root',
      notionConfigured: false,
    }),
  );
  assert.throws(() =>
    parseCollection(
      {
        commits: [{ ...commit, date: '2026-11-09' }],
        warnings: [],
        diagnostics,
      },
      range,
    ),
  );
  assert.throws(() =>
    parsePageResponse({ page: { ...page, url: 'javascript:alert(1)' } }),
  );
  assert.throws(() =>
    parsePublication(
      { page, published: [], skipped: [], complete: false },
      range,
    ),
  );
  assert.equal(
    parsePublication(
      { page, published: [range.start], skipped: [], complete: true },
      range,
    ).complete,
    true,
  );
});

test('collection diagnostics distinguish known zero from unknown and reject invalid counts', () => {
  const diagnostic = {
    repository: 'project/api',
    status: 'author-empty',
    totalInPeriod: 4,
    collected: 0,
    latestCommitDate: null,
  };
  const payload = { commits: [], warnings: [], diagnostics: [diagnostic] };
  assert.deepEqual(parseCollection(payload, range).diagnostics, [diagnostic]);
  const missing = { ...diagnostic, status: 'missing-author', collected: null };
  assert.equal(
    parseCollection({ ...payload, diagnostics: [missing] }, range)
      .diagnostics[0].collected,
    null,
  );
  for (const change of [
    { totalInPeriod: -1 },
    { totalInPeriod: 1.2 },
    { collected: 5 },
    { status: 'unknown' },
    { latestCommitDate: '2026-02-30' },
  ]) {
    assert.throws(() =>
      parseCollection(
        { ...payload, diagnostics: [{ ...diagnostic, ...change }] },
        range,
      ),
    );
  }
  assert.throws(() => parseCollection({ commits: [], warnings: [] }, range));
});

test('repository inventory keeps valid nested paths while reporting unreadable folders', () => {
  const inventory = {
    repositories: [{ id: 'project/api', name: 'project/api' }],
    repositoryWarnings: ['unreadable: 폴더를 읽을 수 없어요.'],
    rootLabel: 'fixture',
    notionConfigured: false,
    aiConfigured: false,
  };
  assert.deepEqual(parseBootstrap(inventory), inventory);
  assert.throws(() =>
    parseBootstrap({ ...inventory, repositoryWarnings: 'invalid' }),
  );
});

test('weekly summary boundaries preserve separate saved summaries and detect changed source drafts', () => {
  const generated = {
    markdown: '### 주요 업무\n- 요청 처리 수정 (11.02)',
    model: 'gpt-5-mini',
  };
  assert.deepEqual(parseGeneratedSummary(generated), generated);
  for (const change of [
    { markdown: '' },
    { markdown: 'x'.repeat(12001) },
    { model: '' },
  ])
    assert.throws(() => parseGeneratedSummary({ ...generated, ...change }));
  const summary = {
    markdown: generated.markdown,
    sourceEntries: saved.entries,
  };
  assert.deepEqual(parseStoredSummary(JSON.stringify(summary), range), summary);
  assert.equal(summaryIsStale(summary, saved.entries), false);
  assert.equal(
    summaryIsStale(summary, [{ ...saved.entries[0], markdown: '수정된 기록' }]),
    true,
  );
  assert.equal(summaryIsStale(summary, []), true);
  assert.equal(
    summaryIsStale(summary, [
      ...saved.entries,
      { date: '2026-11-03', markdown: ' ' },
    ]),
    false,
  );
  const twoDays = [
    ...saved.entries,
    { date: '2026-11-03', markdown: '추가 기록' },
  ];
  assert.equal(
    summaryIsStale(
      { ...summary, sourceEntries: twoDays },
      [...twoDays].reverse(),
    ),
    false,
  );
  for (const sourceEntries of [
    [],
    [...saved.entries, ...saved.entries],
    [{ date: '2026-11-09', markdown: 'outside' }],
  ])
    assert.throws(() =>
      parseStoredSummary(JSON.stringify({ ...summary, sourceEntries }), range),
    );
  assert.throws(() => parseStoredSummary('{', range));
  assert.deepEqual(parseDraft(JSON.stringify(saved), range), saved);
});

test('conversation API parsing keeps long in-range previews and validates counts and opaque references', () => {
  const item = {
    id: 'a'.repeat(32),
    source: 'codex',
    project: 'api',
    title: '오류 처리',
    dates: [range.start],
    messageCount: 2,
    characters: 40,
    truncated: false,
  };
  const data = { conversations: [item], warnings: [] };
  assert.deepEqual(parseConversations(data, range), data);
  const source = {
    source: 'codex',
    project: 'api',
    title: '오류 처리',
    date: range.start,
    text: '사용자: 오류 처리\nAI 응답(미검증): 검토',
    messageCount: 2,
    truncated: false,
  };
  const preview = {
    previewId: 'b'.repeat(32),
    sources: [source],
    characters: source.text.length,
  };
  for (const provider of ['codex', 'kiro', 'claude']) {
    const conversations = [{ ...item, source: provider }];
    assert.deepEqual(parseConversations({ conversations, warnings: [] }, range).conversations, conversations);
    const sources = [{ ...source, source: provider }];
    assert.deepEqual(parseConversationPreview({ ...preview, sources }, range).sources, sources);
  }
  assert.deepEqual(parseConversationPreview(preview, range), preview);
  const longText = '처음 검토. ' + '가'.repeat(21600) + '중간 작업 보존. ' + '나'.repeat(21600) + '마지막 작업.';
  const longSource = { ...source, text: longText, messageCount: 10001 };
  const longPreview = { ...preview, sources: [longSource], characters: longText.length };
  assert.deepEqual(parseConversationPreview(longPreview, range), longPreview);
  const longItem = { ...item, characters: longText.length, messageCount: longSource.messageCount };
  assert.deepEqual(parseConversations({ ...data, conversations: [longItem] }, range).conversations, [longItem]);
  const week = { start: range.start, end: '2026-11-08' };
  const sources = Array.from({ length: 350 }, (_, index) => ({
    ...source, text: `대화 ${index}`, date: `2026-11-${String(index % 7 + 2).padStart(2, '0')}`,
  }));
  const expanded = { ...preview, sources, characters: sources.reduce((sum, item) => sum + item.text.length, 0) };
  assert.equal(parseConversationPreview(expanded, week).sources.length, 350);
  assert.throws(() => parseConversationPreview({ ...expanded, sources: [...sources, source], characters: expanded.characters + source.text.length }, week));
  const largerSources = Array.from({ length: 14 }, (_, index) => ({
    ...source, text: '가'.repeat(index < 10 ? 4286 : 4285),
    date: `2026-11-${String(index % 7 + 2).padStart(2, '0')}`,
  }));
  const largerPreview = { ...preview, sources: largerSources, characters: 60000 };
  assert.equal(parseConversationPreview(largerPreview, week).characters, 60000);
  assert.equal(parseConversationPreview({ ...largerPreview,
    characters: 60001,
    sources: largerSources.map((item, index) => index === 0 ? { ...item, text: item.text + '가' } : item),
  }, week).characters, 60001);
  const maximumSources = sources.map(item => ({ ...item, text: '가'.repeat(6000) }));
  assert.equal(parseConversationPreview({ ...preview, sources: maximumSources, characters: 2100000 }, week).characters, 2100000);
  for (const change of [
    { id: '../file' },
    { source: 'other' },
    { dates: ['2026-11-09'] },
    { characters: -1 },
    ...[0, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1, '2'].map(messageCount => ({ messageCount })),
    { project: '../outside' },
  ])
    assert.throws(() =>
      parseConversations(
        { ...data, conversations: [{ ...item, ...change }] },
        range,
      ),
    );
  for (const change of [
    { previewId: 'bad' },
    { sources: [] },
    ...[0, -1, 1.5, Infinity, NaN, '40', preview.characters + 1].map(characters => ({ characters })),
    { sources: [{ ...source, date: '2026-11-09' }] },
    { sources: [{ ...source, text: '' }] },
    { sources: [{ ...source, text: ' ' }] },
    { sources: [{ ...source, text: 6001 }] },
  ])
    assert.throws(() =>
      parseConversationPreview({ ...preview, ...change }, range),
    );
});
