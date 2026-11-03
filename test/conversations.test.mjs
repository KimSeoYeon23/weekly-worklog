import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  writeFile,
  appendFile,
  symlink,
  truncate,
  rm,
  readFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createConversationStore } from '../lib/conversations.mjs';

const range = { start: '2026-11-02', end: '2026-11-06' };
const nativeId = '11111111-1111-4111-8111-111111111111';
const line = (value) => JSON.stringify(value) + '\n';
const codexMessage = (
  role,
  text,
  timestamp = '2026-11-02T02:00:00Z',
  phase,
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
const kiroPrompt = (text, timestamp = 1793584800) => ({
  version: '1',
  kind: 'Prompt',
  data: { content: [{ kind: 'text', data: text }], meta: { timestamp } },
});
const kiroAssistant = (text) => ({
  version: '1',
  kind: 'AssistantMessage',
  data: {
    content: [
      { kind: 'thinking', data: { text: 'private reasoning fixture' } },
      { kind: 'text', data: text },
    ],
  },
});

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'worklog-conversations-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, 'work');
  const codexRoot = join(base, 'codex');
  const kiroRoot = join(base, 'kiro');
  await Promise.all([mkdir(root), mkdir(codexRoot), mkdir(kiroRoot)]);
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
    codexFile,
    kiroFile,
    listKiroSessions,
  };
}

async function v3Fixture(f, workspacePaths = [f.root], id = nativeId) {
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
  const message = (payload, timestamp = '2026-11-02T02:00:00Z') => ({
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
    Array(6).fill(ids[0]),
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

test('recent bounded excerpts preserve first question and latest response and mark clipping', async (t) => {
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
  const item = list.conversations.find((item) => item.source === 'kiro');
  assert(item.truncated);
  const { sources } = store.preview({ ...range, ids: [item.id] });
  assert(sources[0].text.length <= 6000);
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
