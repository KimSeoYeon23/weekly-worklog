import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftGenerator } from '../src/ai-draft.ts';
import type { StatusError } from '@weekly-worklog/shared';
import type { ProviderRequest, SentInput, SentSource } from './provider-types.ts';

const range = { start: '2026-11-02', end: '2026-11-06' };
const payload = {
  ...range,
  entries: [
    {
      date: '2026-11-02',
      markdown: '### 요청 처리\n- 입력 처리 수정\n- 테스트 아직 미실행',
      privateField: 'never-send',
    },
    {
      date: '2026-11-03',
      markdown: '- 요청 처리 테스트 3개 통과\n- 배포는 대기 중',
    },
  ],
};
const output = {
  work: [
    {
      text: '요청 입력 처리를 수정하고 후속 테스트를 진행함',
      sourceIds: ['d0', 'd1'],
    },
  ],
  results: [{ text: '요청 처리 테스트 3개 통과', sourceIds: ['d1'] }],
  remaining: [{ text: '배포 대기 중', sourceIds: ['d1'] }],
};
const completed = (value: unknown = output) => ({
  status: 'completed',
  output: [
    {
      type: 'message',
      content: [{ type: 'output_text', text: JSON.stringify(value) }],
    },
  ],
});
const generatorFor = (value: unknown = output) =>
  createDraftGenerator({
    apiKey: 'fixture',
    fetchImpl: async () => Response.json(completed(value)),
  });

test('weekly inputs redact credentials, emails and whole private-key blocks without changing daily drafts', async () => {
  const input = { ...range, entries: [{ date: range.start, markdown: [
    '### 입력 처리 보완', '- 테스트 미실행',
    'password=fixture-summary-private', 'fixture@example.invalid',
    `ntn_${'B'.repeat(48)}`,
    '-----BEGIN PRIVATE KEY-----', 'opaque-weekly-fixture', '-----END PRIVATE KEY-----',
  ].join('\n') }] };
  const original = structuredClone(input);
  let sources!: SentSource[];
  const result = await createDraftGenerator({
    apiKey: 'fixture',
    fetchImpl: async (_url, options) => {
      sources = (JSON.parse((JSON.parse(options!.body as string) as ProviderRequest).input[1].content) as SentInput).sources;
      return Response.json(completed({ work: [{ text: '입력 처리를 보완함', sourceIds: ['d0'] }], results: [], remaining: [] }));
    },
  }).summarize(input);
  assert.deepEqual(input, original);
  assert.equal(sources.length, 1);
  assert.equal(sources[0].id, 'd0');
  assert.equal(sources[0].date, range.start);
  assert.doesNotMatch(JSON.stringify(sources), /fixture-summary-private|fixture@example\.invalid|ntn-B|opaque-weekly-fixture/);
  assert.match(sources[0].text, /입력 처리 보완/);
  assert.match(sources[0].text, /테스트 미실행/);
  assert.match(result.markdown, /11\.02/);
  assert.doesNotMatch(JSON.stringify(result), /fixture-summary-private|opaque-weekly-fixture/);
});

test('weekly summary combines dates and cites the source dates without changing daily drafts', async () => {
  const original = structuredClone(payload);
  let sent!: ProviderRequest;
  const generator = createDraftGenerator({
    apiKey: 'fixture-secret',
    fetchImpl: async (url, options) => {
      assert.equal(url, 'https://api.openai.com/v1/responses');
      assert.equal(options!.redirect, 'error');
      sent = (JSON.parse(options!.body as string) as ProviderRequest);
      return Response.json(completed());
    },
  });
  const summary = await generator.summarize(payload);
  assert.equal(sent.store, false);
  assert.equal(sent.text.format.strict, true);
  assert.equal(sent.text.format.name, 'weekly_summary');
  assert.doesNotMatch(JSON.stringify(sent.input), /never-send|fixture-secret/);
  const sources = (JSON.parse(sent.input[1].content) as SentInput).sources;
  assert.deepEqual(
    sources.map((source) => source.date),
    ['2026-11-02', '2026-11-03'],
  );
  assert.equal(sources[0].text, payload.entries[0].markdown);
  assert.match(summary.markdown, /2026\.11\.02 ~ 2026\.11\.06/);
  assert.match(summary.markdown, /### 주요 업무/);
  assert.match(summary.markdown, /### 확인된 결과/);
  assert.match(summary.markdown, /### 이슈와 남은 일/);
  assert.match(
    summary.markdown,
    /요청 입력 처리를 수정하고 후속 테스트를 진행함 \(11\.02, 11\.03\)/,
  );
  assert.equal(summary.model, 'gpt-5-mini');
  assert.deepEqual(payload, original);
});

test('empty result and remaining sections are rendered as unrecorded', async () => {
  const result = await generatorFor({
    work: output.work,
    results: [],
    remaining: [],
  }).summarize(payload);
  assert.match(result.markdown, /확인된 결과\n- 기록 미기재/);
  assert.match(result.markdown, /이슈와 남은 일\n- 기록 미기재/);
});

test('invalid and oversized weekly sources fail before a paid request', async () => {
  let calls = 0;
  const generator = createDraftGenerator({
    apiKey: 'fixture',
    fetchImpl: async () => {
      calls++;
      return Response.json(completed());
    },
  });
  for (const change of [
    { entries: [] },
    { entries: null },
    { start: 'bad' },
    { entries: [payload.entries[0], payload.entries[0]] },
    { entries: [{ date: '2026-11-09', markdown: 'outside' }] },
    { entries: [{ date: range.start, markdown: '   ' }] },
    { entries: [{ date: range.start, markdown: 'x'.repeat(12001) }] },
    {
      entries: Array.from({ length: 3 }, (_, i) => ({
        date: `2026-11-0${i + 2}`,
        markdown: 'x'.repeat(11000),
      })),
    },
    { entries: [{ date: range.start, markdown: 'bad\u0000text' }] },
  ])
    await assert.rejects(
      () => generator.summarize({ ...payload, ...change }),
      (error: StatusError) => error.status === 400,
    );
  assert.equal(calls, 0);
});

test('rejects ungrounded references, extra fields and malformed weekly summaries', async () => {
  for (const value of [
    { ...output, extra: 'injected' },
    { ...output, work: null },
    { work: [], results: [], remaining: [] },
    { ...output, work: Array.from({ length: 7 }, () => output.work[0]) },
    ...[
      { text: ' ', sourceIds: ['d0'] },
      { text: 'x'.repeat(501), sourceIds: ['d0'] },
      { text: 'bad\n### injection', sourceIds: ['d0'] },
      { text: 'unknown', sourceIds: ['d99'] },
      { text: 'missing evidence', sourceIds: [] },
      { text: 'duplicate', sourceIds: ['d0', 'd0'] },
      { text: 'extra', sourceIds: ['d0'], details: 'injected' },
    ].map((item) => ({ ...output, work: [item] })),
  ])
    await assert.rejects(
      () => generatorFor(value).summarize(payload),
      (error: StatusError) => error.status === 502,
    );
});

test('weekly and daily generation share the same lock and recover after an incomplete response', async () => {
  let release!: () => void;
  let fail = true;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const generator = createDraftGenerator({
    apiKey: 'fixture',
    fetchImpl: async () => {
      await pending;
      return Response.json(
        fail ? { status: 'incomplete', output: [] } : completed(),
      );
    },
  });
  const first = generator.summarize(payload);
  await assert.rejects(
    () => generator.summarize(payload),
    (error: StatusError) => error.status === 409,
  );
  await assert.rejects(
    () =>
      generator.generate({
        ...range,
        commits: [],
        notes: { [range.start]: '자료' },
      }),
    (error: StatusError) => error.status === 409,
  );
  release();
  await assert.rejects(
    () => first,
    (error: StatusError) => error.status === 502,
  );
  fail = false;
  assert.match((await generator.summarize(payload)).markdown, /주요 업무/);
});

test('weekly generation respects missing credentials, provider errors and refusal without leaking secrets', async () => {
  await assert.rejects(
    () => createDraftGenerator().summarize(payload),
    (error: StatusError) => error.status === 503,
  );
  for (const response of [
    new Response('private-secret', { status: 401 }),
    new Response('private-secret', { status: 429 }),
    Response.json({
      status: 'completed',
      output: [
        {
          type: 'message',
          content: [{ type: 'refusal', refusal: 'private-secret' }],
        },
      ],
    }),
  ]) {
    const generator = createDraftGenerator({
      apiKey: 'private-secret',
      fetchImpl: async () => response,
    });
    await assert.rejects(
      () => generator.summarize(payload),
      (error: StatusError) =>
        error.status >= 400 && !error.message.includes('private-secret'),
    );
  }
});
