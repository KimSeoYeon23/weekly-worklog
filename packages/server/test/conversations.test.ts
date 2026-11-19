import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  writeFile,
  appendFile,
  symlink,
  cp,
  truncate,
  rm,
  readFile,
} from 'node:fs/promises';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { createConversationStore } from '../src/conversations.ts';
import type { TestContext } from 'node:test';

type Store = ReturnType<typeof createConversationStore>;
type Listed = Awaited<ReturnType<Store['list']>>;
type Fixture = Awaited<ReturnType<typeof fixture>>;

const range = { start: '2026-11-02', end: '2026-11-06' };
const nativeId = '11111111-1111-4111-8111-111111111111';
const line = (value: unknown) => JSON.stringify(value) + '\n';
const codexMessage = (
  role: string,
  text: string,
  timestamp = '2026-11-02T02:00:00Z',
  phase?: string,
) => ({
  timestamp,
  type: 'response_item',
  payload: {
    type: 'message',
    role,
    ...(phase ? { phase } : {}),
    content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }],
  },
});
const kiroPrompt = (text: string, timestamp: unknown = 1793584800) => ({
  version: '1',
  kind: 'Prompt',
  data: { content: [{ kind: 'text', data: text }], meta: { timestamp } },
});
const kiroAssistant = (text: string) => ({
  version: '1',
  kind: 'AssistantMessage',
  data: {
    content: [
      { kind: 'thinking', data: { text: 'private reasoning fixture' } },
      { kind: 'text', data: text },
    ],
  },
});

async function fixture(t: TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'worklog-conversations-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, 'work');
  const codexRoot = join(base, 'codex');
  const kiroRoot = join(base, 'kiro');
  const claudeRoot = join(base, 'claude');
  await Promise.all([mkdir(root), mkdir(codexRoot), mkdir(kiroRoot), mkdir(claudeRoot)]);
  const codexFile = join(codexRoot, 'rollout.jsonl');
  const kiroFile = join(kiroRoot, nativeId + '.jsonl');
  await writeFile(
    codexFile,
    [
      {
        timestamp: '2026-10-01T00:00:00Z',
        type: 'session_meta',
        payload: { cwd: root, id: nativeId },
      },
      codexMessage('developer', 'private developer fixture'),
      codexMessage(
        'user',
        '# AGENTS.md instructions\nprivate instructions fixture',
      ),
      codexMessage('user', '지난 주 기록', '2026-10-30T02:00:00Z'),
      codexMessage(
        'user',
        '입력 오류를 확인하자.\n```ts\nprivate code fixture\n```\nconst refreshToken = "fixture-private-value";\nfixture@example.invalid',
      ),
      codexMessage(
        'assistant',
        'private progress fixture',
        undefined,
        'commentary',
      ),
      codexMessage(
        'assistant',
        '입력 조건을 확인하도록 수정함.',
        undefined,
        'final_answer',
      ),
      {
        type: 'response_item',
        payload: {
          type: 'function_call_output',
          output: 'private tool fixture',
        },
      },
      {
        type: 'response_item',
        payload: {
          type: 'reasoning',
          summary: [{ text: 'private reasoning fixture' }],
        },
      },
    ]
      .map(line)
      .join(''),
  );
  await writeFile(
    kiroFile,
    [
      kiroPrompt('오류 안내를 정리하자.'),
      kiroAssistant('안내 문구 변경을 제안함. 검증은 아직 안 함.'),
      {
        version: '1',
        kind: 'ToolResults',
        data: { output: 'private tool fixture' },
      },
    ]
      .map(line)
      .join(''),
  );
  const listKiroSessions = async () => [
    { cwd: root, sessions: [{ sessionId: nativeId }], complete: true },
  ];
  return {
    base,
    root,
    codexRoot,
    kiroRoot,
    claudeRoot,
    codexFile,
    kiroFile,
    listKiroSessions,
  };
}

async function v3Fixture(f: Fixture, workspacePaths: unknown[] = [f.root], id = nativeId) {
  const kiroV3Root = join(f.base, 'v3');
  const directory = join(kiroV3Root, 'a'.repeat(16), `sess_${id}`);
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, 'session.json'),
    JSON.stringify({
      schemaVersion: 1,
      workspacePaths,
      createdAt: '2026-10-01T00:00:00Z',
      lastModifiedAt: '2026-11-03T00:00:00Z',
    }),
  );
  const message = (payload: Record<string, unknown>, timestamp: unknown = '2026-11-02T02:00:00Z') => ({
    timestamp,
    payload,
  });
  await writeFile(
    join(directory, 'messages.jsonl'),
    [
      message({ type: 'agent_note', content: 'private agent instructions' }),
      message({
        type: 'user',
        content:
          'V3 입력 오류 확인\n```ts\nprivate code fixture\n```\napi_key=private-key',
      }),
      message({ type: 'turn_start', turnId: 'turn-1' }),
      message({
        type: 'assistant',
        operationType: 'Reasoning',
        content: 'private reasoning fixture',
        turnId: 'turn-1',
      }),
      message({
        type: 'assistant',
        operationType: 'Say',
        content: 'private progress fixture',
        turnId: 'turn-1',
      }),
      message({
        type: 'tool_result',
        content: 'private tool fixture',
        turnId: 'turn-1',
      }),
      message({
        type: 'assistant',
        operationType: 'Say',
        content: 'V3 입력 오류 안내를 보완함.',
        turnId: 'turn-1',
      }),
      message({ type: 'turn_end', stopReason: 'end_turn', turnId: 'turn-1' }),
      message(
        { type: 'user', content: 'V3 다음 날 검토' },
        '2026-11-03T01:00:00Z',
      ),
      message({ type: 'turn_start', turnId: 'turn-2' }),
      message({
        type: 'assistant',
        operationType: 'Say',
        content: 'private incomplete response',
        turnId: 'turn-2',
      }),
      message({ type: 'turn_end', stopReason: 'error', turnId: 'turn-2' }),
    ]
      .map(line)
      .join(''),
  );
  return { kiroV3Root, directory, message };
}

test('imports Kiro V3 local sessions independently from the V2 CLI list and keeps only completed visible replies', async (t) => {
  const f = await fixture(t);
  const v3 = await v3Fixture(f);
  const store = createConversationStore({
    ...f,
    ...v3,
    listKiroSessions: async () => [],
  });
  const listed = await store.list(range);
  const items = listed.conversations.filter((item) => item.source === 'kiro');
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].dates, ['2026-11-02', '2026-11-03']);
  const preview = store.preview({ ...range, ids: [items[0].id] });
  assert.match(JSON.stringify(preview.sources), /V3 입력 오류 안내를 보완/);
  assert.match(JSON.stringify(preview.sources), /V3 다음 날 검토/);
  assert.doesNotMatch(JSON.stringify(preview), /private|sess_|workspacePaths/);
  const withoutV2 = await createConversationStore({
    ...f,
    ...v3,
    listKiroSessions: async () => {
      throw new Error('private v2 failure');
    },
  }).list(range);
  assert.equal(
    withoutV2.conversations.filter((item) => item.source === 'kiro').length,
    1,
  );
  assert(withoutV2.warnings.some((warning) => warning.startsWith('Kiro V2:')));
  assert.doesNotMatch(JSON.stringify(withoutV2), /private v2 failure/);
});

test('V3 discovery preserves project boundaries and refuses escaped, mixed-workspace or linked histories', async (t) => {
  const f = await fixture(t);
  const project = join(f.root, 'api');
  await mkdir(join(project, '.git'), { recursive: true });
  const valid = await v3Fixture(f, [project]);
  await v3Fixture(f, [project, f.base], '22222222-2222-4222-8222-222222222222');
  const outside = await v3Fixture(
    f,
    [f.base],
    '33333333-3333-4333-8333-333333333333',
  );
  const linked = await v3Fixture(
    f,
    [project],
    '44444444-4444-4444-8444-444444444444',
  );
  await rm(join(linked.directory, 'messages.jsonl'));
  await symlink(
    join(outside.directory, 'messages.jsonl'),
    join(linked.directory, 'messages.jsonl'),
  );
  const store = createConversationStore({ ...f, ...valid });
  const listed = await store.list({ ...range, repositories: ['api'] });
  assert.equal(listed.conversations.length, 1);
  assert.equal(listed.conversations[0].project, 'api');
});

test('lists both local providers with only in-range visible text and opaque app references', async (t) => {
  const f = await fixture(t);
  const store = createConversationStore(f);
  const result = await store.list(range);
  assert.equal(result.conversations.length, 2);
  assert.deepEqual(
    new Set(result.conversations.map((item) => item.source)),
    new Set(['codex', 'kiro']),
  );
  assert(result.conversations.every((item) => /^[a-f0-9]{32}$/.test(item.id)));
  assert(
    result.conversations.every((item) =>
      item.dates.every((date) => date >= range.start && date <= range.end),
    ),
  );
  assert.doesNotMatch(
    JSON.stringify(result),
    /11111111-1111|private|fixture@example\.invalid|지난 주 기록/,
  );
  const preview = store.preview({
    ...range,
    ids: result.conversations.map((item) => item.id),
  });
  const text = JSON.stringify(preview.sources);
  assert.match(text, /입력 조건을 확인/);
  assert.match(text, /변경을 제안/);
  assert.match(text, /AI 응답.*미검증/);
  assert.doesNotMatch(
    text,
    /private|fixture@example\.invalid|지난 주 기록|AGENTS.md/,
  );
  assert(preview.characters > 0 && preview.characters <= 30000);
});

test('excludes Markdown fence variants and keeps legacy final messages without phases', async (t) => {
  const f = await fixture(t);
  await appendFile(
    f.codexFile,
    [
      codexMessage('assistant', '과거 형식 최종 응답'),
      codexMessage(
        'assistant',
        'private analysis fixture',
        undefined,
        'analysis',
      ),
      codexMessage(
        'user',
        '코드 제외 확인\n~~~ts\nprivate tilde fixture\n~~~\n설명 보존\n````md\n```js\nprivate nested fixture\n```\n````\n마지막 설명\n~~~\nprivate unclosed fixture',
      ),
    ]
      .map(line)
      .join(''),
  );
  const store = createConversationStore(f);
  const listed = await store.list(range);
  const preview = store.preview({
    ...range,
    ids: listed.conversations.map((item) => item.id),
  });
  const text = JSON.stringify(preview.sources);
  assert.match(text, /과거 형식 최종 응답/);
  assert.match(text, /설명 보존/);
  assert.match(text, /마지막 설명/);
  assert.doesNotMatch(text, /private/);
});

test('preserves detailed explanations and their follow-up messages', async (t) => {
  const f = await fixture(t);
  const explanation = '입력 검사 배경 설명. '.repeat(150) +
    '\n호환성: 기존 요청 형식은 유지하고 빈 입력만 별도 오류로 구분하기로 논의함.\n' +
    '적용 범위 설명. '.repeat(100) + '\n외부 연동 확인은 남아 있음.';
  assert(explanation.length > 1500 && explanation.length < 4000);
  await writeFile(f.codexFile, [
    { type: 'session_meta', payload: { cwd: f.root } },
    codexMessage('user', '입력 검사 방식을 검토하자.'),
    codexMessage('assistant', explanation, undefined, 'final_answer'),
    codexMessage('user', '이 내용으로 정리해줘.'),
  ].map(line).join(''));
  const store = createConversationStore(f);
  const listed = await store.list(range);
  const item = listed.conversations.find(item => item.source === 'codex')!;
  const preview = store.preview({ ...range, ids: [item.id] });
  assert.match(preview.sources[0].text, /호환성: 기존 요청 형식은 유지하고 빈 입력만 별도 오류로 구분/);
  assert.match(preview.sources[0].text, /외부 연동 확인은 남아 있음/);
  assert.match(preview.sources[0].text, /이 내용으로 정리해줘/);
  assert.equal(preview.sources[0].messageCount, 3);
  assert(preview.characters <= 6000);
});

test('preserves every long message without shortening and keeps chronological order', async (t) => {
  const f = await fixture(t);
  const messages = Array.from({ length: 9 }, (_, index) => codexMessage('assistant',
    `변경 ${index}: 입력 조건 ${index}을 검토함.\n` + '판단 이유와 적용 범위 설명. '.repeat(36) + `\n제약 ${index}: 외부 확인은 남아 있음.`,
    `2026-11-02T02:${String(index + 1).padStart(2, '0')}:00Z`, 'final_answer'));
  await writeFile(f.codexFile, [
    { type: 'session_meta', payload: { cwd: f.root } },
    codexMessage('user', '입력 변경의 범위와 이유를 검토하자.'), ...messages,
  ].map(line).join(''));
  const store = createConversationStore(f);
  const listed = await store.list(range);
  const item = listed.conversations.find(item => item.source === 'codex')!;
  const preview = store.preview({ ...range, ids: [item.id] });
  const source = preview.sources[0];
  assert.equal(source.messageCount, 10);
  for (let index = 0; index < 9; index++) {
    assert(source.text.includes(messages[index].payload.content[0].text));
    if (index) assert(source.text.indexOf(`변경 ${index - 1}:`) < source.text.indexOf(`변경 ${index}:`));
  }
  assert.equal(source.truncated, false);
  assert(preview.characters > 6000);
  assert.equal(item.characters, preview.characters);
  assert.deepEqual(store.getSources(preview.previewId, range), preview.sources);
});

test('long messages retain their middle and emoji while redacting secrets and code', async (t) => {
  const f = await fixture(t);
  await writeFile(f.codexFile, [
    { type: 'session_meta', payload: { cwd: f.root } },
    codexMessage('user', '긴 설명 발췌를 확인하자.'),
    codexMessage('assistant', '😀'.repeat(1400) + '\n중간 판단: 기존 요청과 호환되도록 결정함.\n' +
      '\nAPI_KEY=fixture-expanded-private\n~~~js\nfixture-expanded-code\n~~~\n' +
      '😀'.repeat(1400) + '\n외부 검증은 수행하지 않음.', undefined, 'final_answer'),
  ].map(line).join(''));
  const store = createConversationStore(f);
  const listed = await store.list(range);
  const item = listed.conversations.find(item => item.source === 'codex')!;
  const preview = store.preview({ ...range, ids: [item.id] });
  const source = preview.sources[0];
  assert(source.truncated);
  assert(source.text.length > 5600);
  assert.equal([...source.text].filter(point => point === '😀').length, 2800);
  assert.match(source.text, /중간 판단: 기존 요청과 호환되도록 결정함/);
  assert.match(source.text, /외부 검증은 수행하지 않음/);
  assert.doesNotMatch(source.text, /fixture-expanded-private|fixture-expanded-code/);
  for (const point of source.text) assert(!/^[\uD800-\uDFFF]$/.test(point));
});

test('keeps every intermediate message beyond the former daily limit', async (t) => {
  const f = await fixture(t);
  await writeFile(f.codexFile, [
    { type: 'session_meta', payload: { cwd: f.root } },
    codexMessage('user', '첫 질문: 입력 검토'),
    ...Array.from({ length: 30 }, (_, index) => codexMessage('assistant',
      `응답 ${index}: ` + '짧은 검토 내용. '.repeat(30), undefined, 'final_answer')),
  ].map(line).join(''));
  const store = createConversationStore(f);
  const listed = await store.list(range);
  const item = listed.conversations.find(item => item.source === 'codex')!;
  const preview = store.preview({ ...range, ids: [item.id] });
  const source = preview.sources[0];
  assert.equal(source.truncated, false);
  assert.equal(source.messageCount, 31);
  assert.match(source.text, /첫 질문: 입력 검토/);
  assert.match(source.text, /응답 29:/);
  for (let index = 0; index < 30; index++) assert(source.text.includes((`응답 ${index}: ` + '짧은 검토 내용. '.repeat(30)).trim()));
  assert(source.text.length > 6000);
});

test('preview accepts fifty sessions across seven days without a total character cap but rejects fifty-one', async (t) => {
  const f = await fixture(t);
  const week = { start: range.start, end: '2026-11-08' };
  for (let index = 0; index < 51; index++)
    await writeFile(join(f.codexRoot, `selection-${index}.jsonl`), [
      { type: 'session_meta', payload: { cwd: f.root } },
      ...Array.from({ length: 7 }, (_, day) =>
        codexMessage('user', `선택 한도 ${index} 날짜 ${day}`, `2026-11-${String(day + 2).padStart(2, '0')}T02:00:00Z`)),
    ].map(line).join(''));
  const store = createConversationStore(f);
  const listed = await store.list(week);
  const ids = listed.conversations.filter(item => item.title.startsWith('선택 한도')).map(item => item.id);
  assert.equal(ids.length, 51);
  const preview = store.preview({ ...week, ids: ids.slice(0, 50) });
  assert.equal(preview.sources.length, 350);
  assert.deepEqual(store.getSources(preview.previewId, week), preview.sources);
  assert.throws(() => store.preview({ ...week, ids }), /1~50개/);
  for (let index = 0; index < 11; index++)
    await writeFile(join(f.codexRoot, `selection-${index}.jsonl`), [
      { type: 'session_meta', payload: { cwd: f.root } },
      ...Array.from({ length: 5 }, (_, message) => codexMessage('user', `긴 대화 ${index} ${message} ` + '가'.repeat(1400))),
    ].map(line).join(''));
  const large = await store.list(week);
  const largeIds = large.conversations.filter(item => item.title.startsWith('긴 대화')).map(item => item.id);
  assert.equal(largeIds.length, 11);
  const largerPreview = store.preview({ ...week, ids: largeIds.slice(0, 6) });
  assert(largerPreview.characters > 30000 && largerPreview.characters <= 60000);
  const fullPreview = store.preview({ ...week, ids: largeIds });
  assert(fullPreview.characters > 60000);
  assert.equal(fullPreview.characters, large.conversations.filter(item => largeIds.includes(item.id)).reduce((sum, item) => sum + item.characters, 0));
  assert.deepEqual(store.getSources(fullPreview.previewId, week), fullPreview.sources);
});

test('preview freezes exact data, expires, and cannot be replaced with paths or native IDs', async (t) => {
  const f = await fixture(t);
  let time = Date.now();
  const store = createConversationStore({ ...f, now: () => time });
  const listed = await store.list(range);
  const ids = [listed.conversations[0].id];
  const preview = store.preview({ ...range, ids });
  await appendFile(
    f.codexFile,
    line(codexMessage('user', 'new data after preview')),
  );
  assert.deepEqual(store.getSources(preview.previewId, range), preview.sources);
  const returned = store.getSources(preview.previewId, range);
  returned[0].text = 'mutated';
  assert.notEqual(
    store.getSources(preview.previewId, range)[0].text,
    'mutated',
  );
  for (const badIds of [
    [nativeId],
    ['../file'],
    [ids[0], ids[0]],
    [],
    Array<string>(6).fill(ids[0]),
  ])
    assert.throws(() => store.preview({ ...range, ids: badIds }));
  assert.throws(() =>
    store.getSources(preview.previewId, {
      start: '2026-11-09',
      end: '2026-11-13',
    }),
  );
  time += 16 * 60 * 1000;
  assert.throws(() => store.getSources(preview.previewId, range), /미리보기/);
  assert.equal(
    (await readFile(f.codexFile, 'utf8')).includes('new data after preview'),
    true,
  );
});

test('excludes escaped workspaces and symlinks and reports malformed or unsupported source records', async (t) => {
  const f = await fixture(t);
  await writeFile(
    join(f.codexRoot, 'outside.jsonl'),
    line({ type: 'session_meta', payload: { cwd: f.base } }) +
      line(codexMessage('user', 'outside private data')),
  );
  await symlink(f.codexFile, join(f.codexRoot, 'linked.jsonl'));
  await writeFile(join(f.codexRoot, 'broken.jsonl'), '{broken}\n');
  await appendFile(f.kiroFile, '{unfinished tail');
  const store = createConversationStore(f);
  const listed = await store.list(range);
  assert.equal(listed.conversations.length, 2);
  assert(listed.warnings.length > 0);
  const preview = store.preview({
    ...range,
    ids: listed.conversations.map((item) => item.id),
  });
  assert.doesNotMatch(JSON.stringify(preview), /outside private data/);
});

test('continues valid Codex records when Kiro is unavailable and bounds oversized transcript files', async (t) => {
  const f = await fixture(t);
  const large = join(f.codexRoot, 'too-large.jsonl');
  await writeFile(large, '');
  await truncate(large, 65 * 1024 * 1024);
  const store = createConversationStore({
    ...f,
    listKiroSessions: async () => {
      throw new Error('private upstream error');
    },
  });
  const result = await store.list(range);
  assert.equal(result.conversations.length, 1);
  assert(result.warnings.length > 0);
  assert.doesNotMatch(
    JSON.stringify(result),
    /private upstream error|too-large/,
  );
});

test('oversized JSONL lines remain excluded without losing later eligible messages', async (t) => {
  const f = await fixture(t);
  await appendFile(f.codexFile, [
    codexMessage('user', 'fixture-oversized-line ' + '가'.repeat(512 * 1024)),
    codexMessage('user', '읽기 한도 이후의 정상 설명을 보존함.'),
  ].map(line).join(''));
  const store = createConversationStore(f);
  const listed = await store.list(range);
  const item = listed.conversations.find(item => item.source === 'codex')!;
  const source = store.preview({ ...range, ids: [item.id] }).sources[0];
  assert(listed.warnings.some(warning => warning.includes('전체 확인하지 못했어요')));
  assert.equal(source.messageCount, 3);
  assert.equal(source.truncated, true);
  assert.match(source.text, /읽기 한도 이후의 정상 설명을 보존함/);
  assert.doesNotMatch(source.text, /fixture-oversized-line/);
});

test('Kiro conversations preserve all intermediate explanations without length clipping', async (t) => {
  const f = await fixture(t);
  await writeFile(
    f.kiroFile,
    [
      kiroPrompt('최초 이슈 확인'),
      ...Array.from({ length: 15 }, (_, i) =>
        kiroAssistant(`중간 논의 ${i} ${'내용 '.repeat(600)}`),
      ),
      kiroAssistant('마지막 수정 결과는 직접 확인 필요'),
    ]
      .map(line)
      .join(''),
  );
  const store = createConversationStore(f);
  const list = await store.list(range);
  const item = list.conversations.find((item) => item.source === 'kiro')!;
  assert.equal(item.truncated, false);
  const { sources } = store.preview({ ...range, ids: [item.id] });
  assert.equal(sources[0].messageCount, 17);
  assert(sources[0].text.length > 6000);
  for (let index = 0; index < 15; index++) assert(sources[0].text.includes(`중간 논의 ${index} ${'내용 '.repeat(600)}`.trim()));
  assert.match(sources[0].text, /최초 이슈 확인/);
  assert.match(sources[0].text, /마지막 수정 결과/);
});

test('selected repositories constrain workspace matching and dates use KST message time', async (t) => {
  const f = await fixture(t);
  const project = join(f.root, 'api');
  await mkdir(join(project, '.git'), { recursive: true });
  await writeFile(
    join(f.codexRoot, 'project.jsonl'),
    [
      { type: 'session_meta', payload: { cwd: project } },
      codexMessage('user', 'start-boundary', '2026-11-01T15:00:00Z'),
      codexMessage('user', 'before-boundary', '2026-11-01T14:59:59Z'),
      codexMessage(
        'assistant',
        'end-boundary',
        '2026-11-06T14:59:59Z',
        'final_answer',
      ),
      codexMessage(
        'assistant',
        'after-boundary',
        '2026-11-06T15:00:00Z',
        'final_answer',
      ),
    ]
      .map(line)
      .join(''),
  );
  const store = createConversationStore(f);
  const list = await store.list({ ...range, repositories: ['api'] });
  assert.equal(list.conversations.length, 1);
  assert.equal(list.conversations[0].project, 'api');
  const preview = store.preview({ ...range, ids: [list.conversations[0].id] });
  assert.deepEqual(
    preview.sources.map((source) => source.date),
    [range.start, range.end],
  );
  assert.match(JSON.stringify(preview.sources), /start-boundary|end-boundary/);
  assert.doesNotMatch(
    JSON.stringify(preview.sources),
    /before-boundary|after-boundary/,
  );
  await assert.rejects(() =>
    store.list({ ...range, repositories: ['../escape'] }),
  );
});

const claudeMessage = (cwd: unknown, type: string, content: unknown, extra: Record<string, unknown> = {}) => ({
  type, cwd, sessionId: nativeId, timestamp: '2026-11-02T02:00:00Z',
  isSidechain: false,
  message: { role: type, content: typeof content === 'string' ? [{ type: 'text', text: content }] : content,
    ...(type === 'assistant' ? { stop_reason: 'end_turn' } : {}) },
  ...extra,
});
async function claudeFixture(f: Fixture, messages: unknown[], id = nativeId) {
  const directory = join(f.claudeRoot, 'custom-project-name');
  await mkdir(directory, { recursive: true });
  const path = join(directory, id + '.jsonl');
  await writeFile(path, messages.map(line).join(''));
  return { directory, path };
}

test('Claude Code keeps all 45 messages and their complete work explanations beyond 42000 characters', async (t) => {
  const f = await fixture(t);
  const texts = Array.from({ length: 45 }, (_, index) =>
    `작업 ${index}: ` + '작업 배경과 적용 조건을 검토함. '.repeat(index === 20 ? 250 : 45) + `후속 확인 ${index}.`);
  await claudeFixture(f, texts.map((text, index) => claudeMessage(f.root, index % 2 ? 'assistant' : 'user', text)));
  const store = createConversationStore(f);
  const listed = await store.list(range);
  const item = listed.conversations.find(item => item.source === 'claude')!;
  const preview = store.preview({ ...range, ids: [item.id] });
  const source = preview.sources[0];
  assert.equal(source.messageCount, 45);
  assert.equal(source.truncated, false);
  assert(preview.characters > 42000);
  for (const text of texts) assert(source.text.includes(text));
  assert.equal(item.characters, preview.characters);
  assert.deepEqual(store.getSources(preview.previewId, range), preview.sources);
});

test('imports only visible main-session Claude Code messages with existing redaction and frozen previews', async (t) => {
  const f = await fixture(t);
  await claudeFixture(f, [
    { type: 'system', content: 'private system fixture' },
    claudeMessage(f.root, 'user', '업로드 오류를 검토하자.\n```ts\nprivate code fixture\n```\nconst apiKey = "private credential fixture";\nfixture@example.invalid', { origin: { kind: 'human' } }),
    claudeMessage(f.root, 'user', 'private metadata fixture', { isMeta: true }),
    claudeMessage(f.root, 'user', 'private synthetic fixture', { isSynthetic: true }),
    claudeMessage(f.root, 'user', 'private peer fixture', { origin: { kind: 'peer' } }),
    ...['channel', 'task-notification', 'coordinator', 'auto-continuation', 'unclassified'].map(kind =>
      claudeMessage(f.root, 'user', 'private nonhuman fixture', { origin: { kind } })),
    claudeMessage(f.root, 'user', 'private tool result wrapper', { tool_use_result: { content: 'private result' } }),
    claudeMessage(f.root, 'user', 'private local command', { message: { role: 'user', content: '<command-name>/clear</command-name>' } }),
    claudeMessage(f.root, 'user', 'private compact fixture', { isCompactSummary: true }),
    claudeMessage(f.root, 'user', [{ type: 'tool_result', content: 'private tool result' }, { type: 'text', text: 'private tool wrapper' }]),
    claudeMessage(f.root, 'assistant', [{ type: 'thinking', thinking: 'private reasoning fixture' }]),
    claudeMessage(f.root, 'assistant', 'private subagent fixture', { isSidechain: true }),
    claudeMessage(f.root, 'assistant', 'private aborted fixture', { aborted: true }),
    claudeMessage(f.root, 'assistant', 'private error fixture', { isApiErrorMessage: true }),
    claudeMessage(f.root, 'assistant', [{ type: 'text', text: 'private progress fixture' }, { type: 'tool_use', input: { secret: 'private tool input' } }], { message: { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'text', text: 'private progress fixture' }] } }),
    claudeMessage(f.root, 'assistant', 'private incomplete fixture', { message: { role: 'assistant', stop_reason: 'max_tokens', content: [{ type: 'text', text: 'private incomplete fixture' }] } }),
    claudeMessage(f.root, 'assistant', [{ type: 'thinking', thinking: 'private thought' }, { type: 'text', text: '입력 조건을 확인하는 방안을 논의함.' }], { sessionId: undefined, session_id: nativeId }),
  ]);
  const store = createConversationStore(f);
  const listed = await store.list(range);
  assert.equal(listed.conversations.length, 3);
  const item = listed.conversations.find(item => item.source === 'claude')!;
  assert(item);
  assert.equal(item.messageCount, 2);
  assert.equal(item.title, '업로드 오류를 검토하자.');
  assert.match(item.id, /^[a-f0-9]{32}$/);
  const preview = store.preview({ ...range, ids: [item.id] });
  assert.equal(preview.sources[0].source, 'claude');
  assert.match(preview.sources[0].text, /입력 조건을 확인하는 방안을 논의함/);
  assert.doesNotMatch(JSON.stringify(preview), /private|fixture@example|custom-project-name|11111111-1111/);
  assert.deepEqual(store.getSources(preview.previewId, range), preview.sources);
});

test('ignored Claude records cannot discard or scope visible main-session messages', async (t) => {
  for (const metadata of ['different session alias', 'child directory', 'outside directory', 'missing metadata']) {
    await t.test(metadata, async (t) => {
      const f = await fixture(t);
      const child = join(f.root, 'child');
      await mkdir(child);
      const extra = metadata === 'different session alias'
        ? { session_id: '22222222-2222-4222-8222-222222222222' }
        : metadata === 'child directory' ? { cwd: child }
          : metadata === 'outside directory' ? { cwd: f.base }
            : { cwd: undefined, sessionId: undefined };
      const ignored = [
        claudeMessage(f.root, 'assistant', [{ type: 'tool_use', name: 'Read', input: { text: 'private tool input' } }], extra),
        claudeMessage(f.root, 'user', [{ type: 'tool_result', content: 'private tool result' }], extra),
        claudeMessage(f.root, 'assistant', [{ type: 'thinking', thinking: 'private reasoning' }], extra),
        claudeMessage(f.root, 'assistant', 'private unfinished reply', { ...extra,
          message: { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'text', text: 'private progress' }] } }),
        claudeMessage(f.root, 'assistant', 'private incomplete reply', { ...extra,
          message: { role: 'assistant', stop_reason: 'max_tokens', content: [{ type: 'text', text: 'private incomplete' }] } }),
        claudeMessage(f.root, 'user', 'private tool wrapper', { ...extra, tool_use_result: {} }),
        claudeMessage(f.root, 'assistant', 'private failed reply', { ...extra, isApiErrorMessage: true }),
        claudeMessage(f.root, 'assistant', 'private aborted reply', { ...extra, aborted: true }),
        claudeMessage(f.root, 'user', '<command-name>/clear</command-name>', extra),
        claudeMessage(f.root, 'user', '   ', extra),
      ];
      await claudeFixture(f, ignored);
      const store = createConversationStore(f);
      assert.equal((await store.list(range)).conversations.filter(item => item.source === 'claude').length, 0);
      await claudeFixture(f, [ignored[0],
        claudeMessage(f.root, 'user', '업로드 입력 조건을 확인하자.'),
        ...ignored,
        claudeMessage(f.root, 'assistant', '빈 입력을 거부하는 기준을 검토함.'),
        ...ignored,
      ]);
      const listed = await store.list(range);
      const items = listed.conversations.filter(item => item.source === 'claude');
      assert.equal(items.length, 1);
      assert.equal(items[0].messageCount, 2);
      assert.equal(items[0].project, '.');
      assert.equal(items[0].title, '업로드 입력 조건을 확인하자.');
      const preview = store.preview({ ...range, ids: [items[0].id] });
      assert.match(preview.sources[0].text, /업로드 입력 조건을 확인하자/);
      assert.match(preview.sources[0].text, /빈 입력을 거부하는 기준을 검토함/);
      assert.doesNotMatch(JSON.stringify([listed, preview]), /private|command-name|22222222-2222|worklog-conversations-/);
      assert.deepEqual(store.getSources(preview.previewId, range), preview.sources);
    });
  }
});

test('Claude transcript sessionId takes precedence over additional session_id metadata', async (t) => {
  const f = await fixture(t);
  for (const extra of [
    { session_id: '22222222-2222-4222-8222-222222222222' },
    { sessionId: undefined, session_id: nativeId },
  ]) {
    await claudeFixture(f, [
      claudeMessage(f.root, 'user', '입력 조건을 검토하자.', extra),
      claudeMessage(f.root, 'assistant', '빈 입력을 거부하는 기준을 논의함.', extra),
    ]);
    const store = createConversationStore(f);
    const items = (await store.list(range)).conversations.filter(item => item.source === 'claude');
    assert.equal(items.length, 1);
    assert.equal(items[0].messageCount, 2);
    const preview = store.preview({ ...range, ids: [items[0].id] });
    assert.match(preview.sources[0].text, /빈 입력을 거부하는 기준을 논의함/);
    assert.doesNotMatch(JSON.stringify(preview), /22222222-2222|11111111-1111/);
  }
});

test('Claude working-directory changes split allowed projects without mixing their titles or messages', async (t) => {
  const f = await fixture(t);
  const api = join(f.root, 'api');
  const web = join(f.root, 'web');
  await Promise.all([mkdir(join(api, '.git'), { recursive: true }), mkdir(join(web, '.git'), { recursive: true })]);
  await claudeFixture(f, [
    claudeMessage(api, 'user', 'API 입력 조건을 검토하자.'),
    claudeMessage(api, 'assistant', 'API의 빈 입력 처리 기준을 논의함.'),
    claudeMessage(web, 'user', '웹 오류 안내를 검토하자.'),
    claudeMessage(web, 'assistant', '웹의 오류 안내 문구를 논의함.'),
    claudeMessage(api, 'assistant', 'API의 후속 확인 범위를 정리함.', { timestamp: '2026-11-03T02:00:00Z' }),
  ]);
  const store = createConversationStore(f);
  for (const selected of [range, { ...range, repositories: ['api', 'web'] }]) {
    const items = (await store.list(selected)).conversations.filter(item => item.source === 'claude');
    assert.deepEqual(items.map(item => item.project), ['api', 'web']);
    assert.deepEqual(items.map(item => item.title), ['API 입력 조건을 검토하자.', '웹 오류 안내를 검토하자.']);
    assert.deepEqual(items.map(item => item.messageCount), [3, 2]);
    for (const item of items) {
      const preview = store.preview({ ...range, ids: [item.id] });
      assert(preview.sources.every(source => source.project === item.project && source.title === item.title));
      assert.match(JSON.stringify(preview.sources), item.project === 'api' ? /API의 후속 확인/ : /웹의 오류 안내/);
      assert.doesNotMatch(JSON.stringify(preview.sources), item.project === 'api' ? /웹/ : /API/);
      assert.deepEqual(store.getSources(preview.previewId, range), preview.sources);
    }
    assert.deepEqual(store.preview({ ...range, ids: [items[0].id] }).sources.map(source => source.date), [range.start, '2026-11-03']);
  }
  assert.equal((await store.list({ ...range, repositories: ['api'] })).conversations.filter(item => item.source === 'claude').length, 0);
});

test('split Claude projects keep the existing 200-item conversation-index limit', async (t) => {
  const f = await fixture(t);
  const directories = Array.from({ length: 201 }, (_, index) => join(f.root, `project-${index}`));
  await Promise.all(directories.map(path => mkdir(path)));
  await claudeFixture(f, directories.map(cwd => claudeMessage(cwd, 'user', '입력 조건을 검토하자.')));
  await appendFile(f.codexFile, '\n');
  await appendFile(f.kiroFile, '\n');
  const result = await createConversationStore(f).list(range);
  assert.equal(result.conversations.length, 200);
  const claude = result.conversations.filter(item => item.source === 'claude');
  assert.equal(claude.length, 198);
  assert(claude.every(item => item.messageCount === 1));
  assert.equal(new Set(claude.map(item => item.project)).size, 198);
  assert(result.warnings.some(warning => /목록.*200/.test(warning)));
});

test('Claude discovery checks recorded working directories and KST boundaries instead of project folder names', async (t) => {
  const f = await fixture(t);
  const project = join(f.root, 'api');
  await mkdir(join(project, '.git'), { recursive: true });
  await claudeFixture(f, [
    claudeMessage(project, 'user', 'before-boundary', { timestamp: '2026-11-01T14:59:59Z' }),
    claudeMessage(project, 'user', [], { message: { role: 'user', content: 'start-boundary' }, timestamp: '2026-11-01T15:00:00Z' }),
    claudeMessage(project, 'assistant', 'end-boundary', { timestamp: '2026-11-06T14:59:59Z' }),
    claudeMessage(project, 'assistant', 'after-boundary', { timestamp: '2026-11-06T15:00:00Z' }),
  ]);
  const store = createConversationStore(f);
  const listed = await store.list({ ...range, repositories: ['api'] });
  assert.equal(listed.conversations.length, 1);
  assert.equal(listed.conversations[0].source, 'claude');
  assert.equal(listed.conversations[0].project, 'api');
  const preview = store.preview({ ...range, ids: [listed.conversations[0].id] });
  assert.deepEqual(preview.sources.map(item => item.date), [range.start, range.end]);
  assert.match(JSON.stringify(preview), /start-boundary|end-boundary/);
  assert.doesNotMatch(JSON.stringify(preview), /before-boundary|after-boundary/);
});

test('Claude imports reject escaped, mixed-workspace and mismatched sessions and skip linked or subagent files', async (t) => {
  const f = await fixture(t);
  const valid = await claudeFixture(f, [claudeMessage(f.root, 'user', '유효한 대화')]);
  const outsideId = '22222222-2222-4222-8222-222222222222';
  await claudeFixture(f, [claudeMessage(f.base, 'user', 'private escaped workspace', { sessionId: outsideId })], outsideId);
  const mixedId = '33333333-3333-4333-8333-333333333333';
  await claudeFixture(f, [claudeMessage(f.root, 'user', 'private mixed first', { sessionId: mixedId }), claudeMessage(f.base, 'assistant', 'private mixed second', { sessionId: mixedId })], mixedId);
  const mismatchedId = '44444444-4444-4444-8444-444444444444';
  await claudeFixture(f, [claudeMessage(f.root, 'user', 'private wrong session')], mismatchedId);
  const aliasId = '66666666-6666-4666-8666-666666666666';
  await claudeFixture(f, [claudeMessage(f.root, 'user', 'private wrong canonical session', { sessionId: nativeId, session_id: aliasId })], aliasId);
  const nullId = '77777777-7777-4777-8777-777777777777';
  await claudeFixture(f, [claudeMessage(f.root, 'user', 'private null canonical session', { sessionId: null, session_id: nullId })], nullId);
  await symlink(valid.path, join(valid.directory, '55555555-5555-4555-8555-555555555555.jsonl'));
  await mkdir(join(valid.directory, nativeId, 'subagents'), { recursive: true });
  await writeFile(join(valid.directory, nativeId, 'subagents', nativeId + '.jsonl'), line(claudeMessage(f.root, 'user', 'private nested agent')));
  const listed = await createConversationStore(f).list(range);
  assert.equal(listed.conversations.filter(item => item.source === 'claude').length, 1);
  assert.doesNotMatch(JSON.stringify(listed), /private|custom-project-name|11111111-1111/);
});

test('unavailable Claude transcripts do not block Codex or Kiro', async (t) => {
  const f = await fixture(t);
  const listed = await createConversationStore({ ...f, claudeRoot: join(f.base, 'missing') }).list(range);
  assert.equal(listed.conversations.length, 2);
  assert(listed.warnings.some(warning => warning.startsWith('Claude Code:')));
  assert.doesNotMatch(JSON.stringify(listed), /worklog-conversations-|\/missing/);
});

test('oversized Claude transcripts are excluded before reading without blocking the other providers', async (t) => {
  const f = await fixture(t);
  const file = await claudeFixture(f, [claudeMessage(f.root, 'user', '크기 제한 검사')]);
  await truncate(file.path, 65 * 1024 * 1024);
  const result = await createConversationStore(f).list(range);
  assert.equal(result.conversations.length, 2);
  assert(result.warnings.some(warning => warning.includes('크기')));
  assert.doesNotMatch(JSON.stringify(result), /custom-project-name|11111111-1111/);
});

test('credential formats never reach conversation titles, previews or frozen model sources', async (t) => {
  const f = await fixture(t);
  const v3 = await v3Fixture(f);
  const credentials = [
    `sk-proj-${'A'.repeat(48)}`,
    `sk-ant-api03-${'B'.repeat(48)}`,
    `github_pat_${'C'.repeat(64)}`,
    `ntn_${'D'.repeat(48)}`,
  ];
  const content = `${credentials.join('\n')}\n업로드 오류 검토`;
  await writeFile(f.codexFile, [
    { type: 'session_meta', payload: { cwd: f.root } },
    codexMessage('user', content),
  ].map(line).join(''));
  await writeFile(f.kiroFile, line(kiroPrompt(content)));
  await appendFile(join(v3.directory, 'messages.jsonl'), line(v3.message({ type: 'user', content })));
  await claudeFixture(f, [claudeMessage(f.root, 'user', content)]);
  const store = createConversationStore({ ...f, ...v3 });
  const listed = await store.list(range);
  assert.equal(listed.conversations.length, 4);
  const preview = store.preview({ ...range, ids: listed.conversations.map(item => item.id) });
  const frozen = store.getSources(preview.previewId, range);
  for (const data of [listed, preview, frozen]) {
    const serialized = JSON.stringify(data);
    for (const credential of credentials) assert(!serialized.includes(credential));
  }
  assert(JSON.stringify(preview.sources).includes('업로드 오류 검토'));
  assert(JSON.stringify(frozen).includes('업로드 오류 검토'));
});

// Symlink and relative-path guards. Each test builds a valid-looking conversation behind the
// guard and checks that only the real fixture conversations are listed and previewed.
const countBy = (listed: Listed, source: string) => listed.conversations.filter((item) => item.source === source).length;
const previewAll = (store: Store, listed: Listed) =>
  JSON.stringify(listed.conversations.length
    ? store.preview({ ...range, ids: listed.conversations.map((item) => item.id) })
    : {});
const codexConversation = (cwd: string, text: string) =>
  line({ type: 'session_meta', payload: { cwd } }) +
  line(codexMessage('user', text)) +
  line(codexMessage('assistant', `${text} 완료`, undefined, 'final_answer'));
const unknownId = 'f'.repeat(32);

test('Codex discovery skips symlinked files and folders even when they point at valid conversations', async (t) => {
  const f = await fixture(t);
  const baseline = await createConversationStore(f).list(range);
  assert.equal(countBy(baseline, 'codex'), 1);
  const outside = join(f.base, 'outside-codex');
  await mkdir(outside);
  await writeFile(join(outside, 'outside.jsonl'), codexConversation(f.root, 'symlink-outside-codex-marker'));
  await mkdir(join(f.codexRoot, 'real'));
  await writeFile(join(f.codexRoot, 'real', 'real.jsonl'), codexConversation(f.root, 'symlink-real-codex-marker'));
  await symlink(f.codexFile, join(f.codexRoot, 'linked-file.jsonl'));
  await symlink(join(outside, 'outside.jsonl'), join(f.codexRoot, 'linked-outside-file.jsonl'));
  await symlink(outside, join(f.codexRoot, 'linked-outside-dir'));
  await symlink(join(f.codexRoot, 'real'), join(f.codexRoot, 'linked-inside-dir'));
  const store = createConversationStore(f);
  const listed = await store.list(range);
  assert.equal(countBy(listed, 'codex'), 2, 'only the file and the real folder are listed once');
  const text = previewAll(store, listed);
  assert.match(text, /symlink-real-codex-marker/);
  assert.doesNotMatch(text, /symlink-outside-codex-marker/);
  assert.throws(() => store.preview({ ...range, ids: [unknownId] }));
});

test('Claude discovery skips symlinked project folders even when they point at valid conversations', async (t) => {
  const f = await fixture(t);
  const real = await claudeFixture(f, [claudeMessage(f.root, 'user', 'symlink-real-claude-marker')]);
  const outsideId = '22222222-2222-4222-8222-222222222222';
  const outside = join(f.base, 'outside-claude');
  await mkdir(outside);
  await writeFile(join(outside, outsideId + '.jsonl'),
    line(claudeMessage(f.root, 'user', 'symlink-outside-claude-marker', { sessionId: outsideId })));
  await symlink(outside, join(f.claudeRoot, 'linked-outside-project'));
  await symlink(real.directory, join(f.claudeRoot, 'linked-inside-project'));
  const store = createConversationStore(f);
  const listed = await store.list(range);
  assert.equal(countBy(listed, 'claude'), 1, 'the real project folder is listed once');
  const text = previewAll(store, listed);
  assert.match(text, /symlink-real-claude-marker/);
  assert.doesNotMatch(text, /symlink-outside-claude-marker/);
  assert.throws(() => store.preview({ ...range, ids: [unknownId] }));
});

test('Claude discovery skips symlinked transcript files and folders named like transcripts', async (t) => {
  const f = await fixture(t);
  const real = await claudeFixture(f, [claudeMessage(f.root, 'user', 'symlink-real-claude-marker')]);
  const baseline = await createConversationStore(f).list(range);
  const outsideId = '22222222-2222-4222-8222-222222222222';
  const outside = join(f.base, 'outside-claude');
  await mkdir(outside);
  await writeFile(join(outside, outsideId + '.jsonl'),
    line(claudeMessage(f.root, 'user', 'symlink-outside-claude-marker', { sessionId: outsideId })));
  await symlink(join(outside, outsideId + '.jsonl'), join(real.directory, outsideId + '.jsonl'));
  await mkdir(join(real.directory, '33333333-3333-4333-8333-333333333333.jsonl'));
  const store = createConversationStore(f);
  const listed = await store.list(range);
  assert.equal(countBy(listed, 'claude'), 1);
  assert.doesNotMatch(previewAll(store, listed), /symlink-outside-claude-marker/);
  assert.deepEqual(listed.warnings, baseline.warnings, 'skipped entries add no warnings or failures');
  assert.throws(() => store.preview({ ...range, ids: [unknownId] }));
});

test('Kiro V2 lists no session whose transcript file is a symlink and counts it as unsupported', async (t) => {
  const f = await fixture(t);
  const linkedId = '22222222-2222-4222-8222-222222222222';
  const outside = join(f.base, 'outside-kiro');
  await mkdir(outside);
  await cp(f.kiroFile, join(outside, linkedId + '.jsonl'));
  await symlink(join(outside, linkedId + '.jsonl'), join(f.kiroRoot, linkedId + '.jsonl'));
  const store = createConversationStore({ ...f, listKiroSessions: async () => [
    { cwd: f.root, sessions: [{ sessionId: nativeId }, { sessionId: linkedId }], complete: true },
  ] });
  const listed = await store.list(range);
  assert.equal(countBy(listed, 'kiro'), 1);
  assert(listed.warnings.some((warning) => warning.startsWith('Kiro V2:') && warning.includes('1개')));
  assert.throws(() => store.preview({ ...range, ids: [unknownId] }));
});

test('Kiro V3 skips a session whose session.json is a symlink', async (t) => {
  const f = await fixture(t);
  const valid = await v3Fixture(f);
  const linked = await v3Fixture(f, [f.root], '22222222-2222-4222-8222-222222222222');
  const outside = join(f.base, 'outside-v3');
  await mkdir(outside);
  await cp(join(linked.directory, 'session.json'), join(outside, 'session.json'));
  await rm(join(linked.directory, 'session.json'));
  await symlink(join(outside, 'session.json'), join(linked.directory, 'session.json'));
  const store = createConversationStore({ ...f, ...valid, listKiroSessions: async () => [] });
  const listed = await store.list(range);
  assert.equal(countBy(listed, 'kiro'), 1);
  assert(listed.warnings.some((warning) => warning.startsWith('Kiro V3:')));
  assert.throws(() => store.preview({ ...range, ids: [unknownId] }));
});

test('Kiro V3 skips a session whose messages.jsonl is a symlink to a valid transcript', async (t) => {
  const f = await fixture(t);
  const valid = await v3Fixture(f);
  const linked = await v3Fixture(f, [f.root], '22222222-2222-4222-8222-222222222222');
  const outside = join(f.base, 'outside-v3');
  await mkdir(outside);
  await cp(join(linked.directory, 'messages.jsonl'), join(outside, 'messages.jsonl'));
  await rm(join(linked.directory, 'messages.jsonl'));
  await symlink(join(outside, 'messages.jsonl'), join(linked.directory, 'messages.jsonl'));
  const store = createConversationStore({ ...f, ...valid, listKiroSessions: async () => [] });
  const listed = await store.list(range);
  assert.equal(countBy(listed, 'kiro'), 1);
  assert(listed.warnings.some((warning) => warning.startsWith('Kiro V3:')));
  assert.throws(() => store.preview({ ...range, ids: [unknownId] }));
});

test('relative working folders are rejected for every provider even when they resolve inside the allowed folder', async (t) => {
  const f = await fixture(t);
  // Resolves to the allowed folder when taken relative to the server process folder.
  const relativeRoot = relative(process.cwd(), f.root);
  assert.notEqual(relativeRoot, f.root);
  await writeFile(join(f.codexRoot, 'relative.jsonl'), codexConversation(relativeRoot, 'relative-codex-marker'));
  const claudeId = '22222222-2222-4222-8222-222222222222';
  await claudeFixture(f, [claudeMessage(relativeRoot, 'user', 'relative-claude-marker', { sessionId: claudeId })], claudeId);
  const relativeKiroId = '33333333-3333-4333-8333-333333333333';
  await cp(f.kiroFile, join(f.kiroRoot, relativeKiroId + '.jsonl'));
  await v3Fixture(f, [relativeRoot], '44444444-4444-4444-8444-444444444444');
  const v3 = { kiroV3Root: join(f.base, 'v3') };
  const store = createConversationStore({ ...f, ...v3, listKiroSessions: async () => [
    { cwd: f.root, sessions: [{ sessionId: nativeId }] },
    { cwd: relativeRoot, sessions: [{ sessionId: relativeKiroId }] },
    { cwd: 'repo', sessions: [{ sessionId: relativeKiroId }] },
    { cwd: '../x', sessions: [{ sessionId: relativeKiroId }] },
  ] });
  const listed = await store.list(range);
  assert.equal(countBy(listed, 'codex'), 1);
  assert.equal(countBy(listed, 'claude'), 0);
  assert.equal(countBy(listed, 'kiro'), 1, 'only the absolute-path Kiro V2 session is listed');
  assert.doesNotMatch(previewAll(store, listed), /relative-(codex|claude)-marker/);
});

test('Claude discovery ignores plain files next to project folders without warnings', async (t) => {
  const f = await fixture(t);
  await claudeFixture(f, [claudeMessage(f.root, 'user', '일반 파일 옆 대화')]);
  const baseline = await createConversationStore(f).list(range);
  await writeFile(join(f.claudeRoot, 'notes.txt'), 'plain file fixture');
  const listed = await createConversationStore(f).list(range);
  assert.equal(countBy(listed, 'claude'), 1);
  assert.deepEqual(listed.warnings, baseline.warnings);
});

test('Kiro V3 accepts a session.json of exactly 1 MiB and rejects one byte more', async (t) => {
  const f = await fixture(t);
  const v3 = await v3Fixture(f);
  const path = join(v3.directory, 'session.json');
  const json = await readFile(path, 'utf8');
  const limit = 1024 * 1024;
  // Whitespace on many short lines keeps each line under the per-line cap.
  const padded = (size: number) => {
    const pad = size - Buffer.byteLength(json);
    return json + ('\n' + ' '.repeat(998) + '\n').repeat(Math.floor(pad / 1000)) + ' '.repeat(pad % 1000);
  };
  await writeFile(path, padded(limit));
  const make = () => createConversationStore({ ...f, ...v3, listKiroSessions: async () => [] });
  assert.equal(countBy(await make().list(range), 'kiro'), 1);
  await writeFile(path, padded(limit + 1));
  const rejected = await make().list(range);
  assert.equal(countBy(rejected, 'kiro'), 0);
  assert(rejected.warnings.some((warning) => warning.startsWith('Kiro V3:')));
});

test('Kiro V3 treats a messages.jsonl folder as a skipped session, not a failed transcript', async (t) => {
  const f = await fixture(t);
  const v3 = await v3Fixture(f);
  await rm(join(v3.directory, 'messages.jsonl'));
  await mkdir(join(v3.directory, 'messages.jsonl'));
  const listed = await createConversationStore({ ...f, ...v3, listKiroSessions: async () => [] }).list(range);
  assert.equal(countBy(listed, 'kiro'), 0);
  assert(listed.warnings.some((warning) => warning.startsWith('Kiro V3:')));
  assert(!listed.warnings.some((warning) => warning.includes('전체 확인하지 못했어요')));
});

test('Kiro V2 counts a transcript folder as unsupported instead of reading it', async (t) => {
  const f = await fixture(t);
  const folderId = '22222222-2222-4222-8222-222222222222';
  await mkdir(join(f.kiroRoot, folderId + '.jsonl'));
  const listed = await createConversationStore({ ...f, listKiroSessions: async () => [
    { cwd: f.root, sessions: [{ sessionId: nativeId }, { sessionId: folderId }], complete: true },
  ] }).list(range);
  assert.equal(countBy(listed, 'kiro'), 1);
  assert(listed.warnings.some((warning) => warning.startsWith('Kiro V2:') && warning.includes('1개')));
  assert(!listed.warnings.some((warning) => warning.includes('전체 확인하지 못했어요')));
});

test('working folders with control characters are rejected even when the folder exists inside the allowed folder', async (t) => {
  const f = await fixture(t);
  const odd = join(f.root, 'odd\u0001folder');
  await mkdir(odd);
  await writeFile(join(f.codexRoot, 'control.jsonl'), codexConversation(odd, 'control-character-marker'));
  const store = createConversationStore(f);
  const listed = await store.list(range);
  assert.equal(countBy(listed, 'codex'), 1);
  assert.doesNotMatch(previewAll(store, listed), /control-character-marker/);
});
