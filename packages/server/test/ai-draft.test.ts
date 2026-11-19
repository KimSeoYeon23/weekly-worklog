import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftGenerator, parseContextWindow } from '../src/ai-draft.ts';
import type { StatusError } from '@weekly-worklog/shared';
import type { ProviderRequest, Schema, SentInput, SentSource } from './provider-types.ts';

// Fixture shapes. Details and issues may carry extra fields that a test adds on purpose.
interface Detail {
  [field: string]: unknown;
  text: string;
  sourceIds: string[];
}
interface IssueSummary {
  [field: string]: unknown;
  sourceId: string;
}
interface TaskFixture {
  [field: string]: unknown;
  date: string;
  title: string;
  issueIds: string[];
  solutionIds: string[];
  verificationIds: string[];
  workDetails: Detail[];
  remainingDetails: Detail[];
}
type CommitRef = { repository: string; hash: string };
interface SolutionGroup {
  [field: string]: unknown;
  sourceIds: string[];
  workDetails: string[];
  remainingDetails: string[];
}

const payload = {
  start: '2026-11-02',
  end: '2026-11-06',
  commits: [
    {
      date: '2026-11-02',
      repository: 'project/api',
      hash: 'a'.repeat(40),
      subject: 'Fix request parsing',
      ignoredPrivateField: 'never-send',
    },
    {
      date: '2026-11-02',
      repository: 'project/web',
      hash: 'b'.repeat(40),
      subject: 'Update request form',
    },
  ],
  notes: {
    '2026-11-02':
      '이슈: 요청 실패\n해결: 입력 처리 수정\n검증: 테스트 22개 통과',
  },
};
const task: TaskFixture = {
  date: '2026-11-02',
  title: '요청 처리 개선',
  issueIds: ['n0'],
  solutionIds: ['c0', 'c1', 'n1'],
  verificationIds: ['n2'],
  workDetails: [],
  remainingDetails: [],
};
// Keep rendering fixtures readable while emitting the provider's grouped solution contract.
function providerTask(task: TaskFixture, conversationIssues: IssueSummary[] = []) {
  const { issueIds, solutionIds, workDetails, ...fields } = task;
  const issues = issueIds.map(sourceId => ({ sourceId,
    summaries: conversationIssues.filter(issue => issue.sourceId === sourceId)
      .map(({ sourceId: _sourceId, ...summary }) => summary),
  }));
  const solutions: SolutionGroup[] = [];
  for (const { text, sourceIds, ...extra } of workDetails) {
    let group = solutions.find(group => JSON.stringify(group.sourceIds) === JSON.stringify(sourceIds));
    if (!group) {
      group = { sourceIds, workDetails: [], remainingDetails: [], ...extra };
      solutions.push(group);
    }
    group.workDetails.push(text);
  }
  const assigned = solutions.flatMap(group => group.sourceIds);
  for (const id of solutionIds) {
    if (assigned.includes(id)) { assigned.splice(assigned.indexOf(id), 1); continue; }
    const pending = fields.remainingDetails.filter(detail =>
      Object.keys(detail).length === 2 && detail.sourceIds.length === 1 && detail.sourceIds[0] === id);
    solutions.push({ sourceIds: [id], workDetails: [], remainingDetails: pending.map(detail => detail.text) });
    fields.remainingDetails = fields.remainingDetails.filter(detail => !pending.includes(detail));
  }
  return { ...fields, issues, solutions };
}
interface ProviderResponse {
  status: string;
  output: [{ type: string }, { type: string; content: { type: string; text: string }[] }];
}
const completed = (tasks: TaskFixture[] = [task], conversationIssues: IssueSummary[] = []): ProviderResponse => ({
  status: 'completed',
  output: [
    { type: 'reasoning' },
    {
      type: 'message',
      content: [
        {
          type: 'output_text',
          text: JSON.stringify({ tasks: tasks.map(task => providerTask(task, conversationIssues)) }),
        },
      ],
    },
  ],
});

test('issue schema binds each conversation to nonempty summaries and only its own excerpt IDs', async () => {
  const conversations = ['codex', 'kiro'].map(source => ({ source, project: 'project', date: payload.start,
    title: '입력 오류 검토', text: '사용자: 빈 입력에서 오류가 발생해 처리 방안을 검토함.' }));
  let calls = 0;
  const result = await createDraftGenerator({ apiKey: 'fixture', loadConversationSources: () => conversations,
    fetchImpl: async (_url, options) => {
      calls++;
      const body = (JSON.parse(options!.body as string) as ProviderRequest);
      const format = body.text.format.schema;
      assert.deepEqual(format.required, ['tasks']);
      assert(!Object.hasOwn(format.properties, 'conversationIssues'));
      for (const variant of format.properties.tasks.items.anyOf) {
        assert(!Object.hasOwn(variant.properties, 'issueIds'));
        assert.equal(variant.properties.issues.items.$ref, '#/$defs/issue');
      }
      const variants = format.$defs.issue.anyOf;
      for (const id of ['a0', 'a1']) {
        const fields = variants.find(variant => new RegExp(variant.properties.sourceId.pattern).test(id))!.properties;
        const sourcePattern = new RegExp(fields.sourceId.pattern);
        assert(sourcePattern.test(id));
        for (const other of ['n0', 'a99', `${id}:e0`, 'a0', 'a1'].filter(other => other !== id))
          assert(!sourcePattern.test(other));
        assert.equal(fields.summaries.minItems, 1);
        assert.equal(fields.summaries.maxItems, 3);
        const evidencePattern = new RegExp(fields.summaries.items.properties.evidenceId.pattern);
        assert(evidencePattern.test(`${id}:e0`));
        for (const other of [`${id}:e1`, 'n0', 'a99:e0']) assert(!evidencePattern.test(other));
      }
      const notes = variants.find(variant => new RegExp(variant.properties.sourceId.pattern).test('n0'))!;
      for (const other of ['c0', 'a0', 'n1']) assert(!new RegExp(notes.properties.sourceId.pattern).test(other));
      assert.equal(notes.properties.summaries.maxItems, 0);
      const output = completed();
      output.output[1].content[0].text = JSON.stringify({ tasks: [{
        date: payload.start, title: '입력 오류 처리 검토', verificationIds: [], remainingDetails: [],
        issues: [
          { sourceId: 'n0', summaries: [] },
          { sourceId: 'a0', summaries: [{ text: '빈 입력에서 오류가 발생함.', evidenceId: 'a0:e0' }] },
        ],
        solutions: [{ sourceIds: ['a0', 'a1'], workDetails: ['빈 입력 처리 방안을 검토함.'], remainingDetails: [] }],
      }] });
      return Response.json(output);
    },
  }).generate({ ...payload, commits: [], notes: { [payload.start]: '이슈: 빈 입력에서 오류 발생' }, conversationPreviewId: 'e'.repeat(32) });
  assert.equal(calls, 1);
  assert.match(result.entries[0].markdown, /- 이슈\n  - 빈 입력에서 오류 발생\n  - 빈 입력에서 오류가 발생함\./);
  assert.match(result.entries[0].markdown, /- 해결\n  - 빈 입력 처리 방안을 검토함\./);
  assert.equal(result.entries[0].markdown.match(/Codex 대화/g)!.length, 1);
});

test('missing issue descriptions and excessive daily tasks have distinct safe errors without retries', async () => {
  const conversations = [{ source: 'codex', project: 'project', date: payload.start,
    title: 'fixture-private-title', text: '사용자: 빈 입력에서 작업이 멈춤.' }];
  let calls = 0;
  const generate = (input: Record<string, unknown>, tasks: TaskFixture[]) => createDraftGenerator({ apiKey: 'fixture', loadConversationSources: () => conversations,
    fetchImpl: async () => { calls++; return Response.json(completed(tasks)); },
  }).generate(input);
  await assert.rejects(() => generate({ ...payload, commits: [], notes: {}, conversationPreviewId: 'e'.repeat(32) }, [
    { ...task, issueIds: ['a0'], solutionIds: [], verificationIds: [] },
  ]), (error: StatusError) => {
    assert.equal(error.status, 502);
    assert.match(error.message, /이슈로 분류한 대화의 설명·본문 근거/);
    assert.match(error.message, /기존 초안은 유지됩니다/);
    assert.doesNotMatch(error.message, /fixture-private/);
    return true;
  });
  const tasks = Array.from({ length: 11 }, (_, index) => ({ ...task, issueIds: [], solutionIds: [`n${index}`], verificationIds: [] }));
  await assert.rejects(() => generate({ ...payload, commits: [], notes: { [payload.start]: tasks.map(() => '해결: 입력 처리 검토').join('\n') } }, tasks), (error: StatusError) => {
    assert.equal(error.status, 502);
    assert.match(error.message, /하루 업무 한도\(10개\)/);
    assert.match(error.message, /기존 초안은 유지됩니다/);
    return true;
  });
  assert.equal(calls, 2);
});

test('grouped issues reject forged references, duplicate assignments and malformed summaries without leaking prose', async () => {
  const source = { source: 'codex', project: 'project', date: payload.start,
    title: '입력 오류 검토', text: '사용자: 빈 입력에서 오류가 발생해 처리 방안을 검토함.' };
  const issue = { sourceId: 'a0', summaries: [{ text: '빈 입력 오류를 조사함. fixture-private-prose', evidenceId: 'a0:e0' }] };
  const base = { date: payload.start, title: '입력 오류 처리', issues: [issue], solutions: [], verificationIds: [], remainingDetails: [] };
  const run = (tasks: unknown) => createDraftGenerator({ apiKey: 'fixture', loadConversationSources: () => [source],
    fetchImpl: async () => {
      const response = completed();
      response.output[1].content[0].text = JSON.stringify({ tasks });
      return Response.json(response);
    },
  }).generate({ ...payload, commits: [], notes: { [payload.start]: '이슈: 입력 처리 문제' }, conversationPreviewId: 'e'.repeat(32) });
  const note = { ...base, issues: [{ sourceId: 'n0', summaries: [] }] };
  for (const changed of [
    { issues: null },
    { issues: [{ ...issue, sourceId: 'unknown' }] },
    { issues: [{ ...issue, sourceId: 'c0' }] },
    { issues: [{ ...issue, sourceId: 'n0' }] },
    { issues: [{ ...issue, extra: true }] },
    { issues: [{ ...issue, summaries: undefined }] },
    { issues: [{ ...issue, summaries: [] }] },
    { issues: [{ ...issue, summaries: [null] }] },
    { issues: [{ ...issue, summaries: [{ text: '근거 없음' }] }] },
    { issues: [{ ...issue, summaries: [{ ...issue.summaries[0], evidenceId: 'a1:e0' }] }] },
    { issues: [{ ...issue, summaries: [{ ...issue.summaries[0], evidenceId: 'a0:e99' }] }] },
    { issues: [{ ...issue, summaries: [{ ...issue.summaries[0], sourceId: 'a1' }] }] },
    { issues: [{ ...issue, summaries: [issue.summaries[0], issue.summaries[0]] }] },
    { issues: [issue, issue] },
    { issueIds: ['a0'] },
    { date: '2026-11-03' },
  ]) await assert.rejects(() => run([{ ...base, ...changed }, note]), (error: StatusError) => {
    assert.equal(error.status, 502);
    assert.match(error.message, /기존 초안은 유지됩니다/);
    assert.doesNotMatch(error.message, /fixture-private-prose/);
    return true;
  });
  await assert.rejects(() => run([base, base, note]), (error: StatusError) => error.status === 502);
  assert.equal((await run([base, note])).taskCount, 2);
});

test('solution groups bind conversation evidence to its description in a single provider field', async () => {
  let calls = 0;
  const run = (solutions: unknown) => createDraftGenerator({ apiKey: 'fixture',
    loadConversationSources: () => [{ source: 'kiro', project: 'project', date: payload.start,
      title: '입력 처리 논의', text: '사용자: 빈 입력 검사 방안을 검토했고 외부 확인은 남음.' }],
    fetchImpl: async (_url, options) => {
      calls++;
      const format = (JSON.parse(options!.body as string) as ProviderRequest).text.format.schema;
      for (const variant of format.properties.tasks.items.anyOf) {
        assert(!Object.hasOwn(variant.properties, 'solutionIds'));
        assert(!Object.hasOwn(variant.properties, 'workDetails'));
        assert(variant.required.includes('solutions'));
      }
      assert(format.$defs.solution.anyOf.every(variant =>
        variant.properties.workDetails.minItems === 1 || variant.properties.remainingDetails.minItems === 1));
      const response = completed();
      response.output[1].content[0].text = JSON.stringify({ tasks: [{
        date: payload.start, title: '입력 처리 논의', issues: [], verificationIds: [], remainingDetails: [], solutions,
      }] });
      return Response.json(response);
    },
  }).generate({ ...payload, commits: [], notes: {}, conversationPreviewId: 'e'.repeat(32) });
  const result = await run([{ sourceIds: ['a0'], workDetails: ['빈 입력을 구분하는 검사 방안을 검토함.'], remainingDetails: ['외부 동작 확인이 남음.'] }]);
  assert.match(result.entries[0].markdown, /- 해결\n  - 빈 입력을 구분하는 검사 방안을 검토함\./);
  assert.match(result.entries[0].markdown, /- 남은 작업\n  - 외부 동작 확인이 남음\./);
  assert.equal(result.entries[0].markdown.match(/Kiro 대화/g)!.length, 1);
  assert.equal(calls, 1);
  await assert.rejects(() => run([{ sourceIds: ['a0'], workDetails: [], remainingDetails: [] }]), (error: StatusError) => error.status === 502 && /대화 1개/.test(error.message));
  assert.equal(calls, 2);
  const valid = { sourceIds: ['a0'], workDetails: ['빈 입력 검사 방안을 검토함.'], remainingDetails: [] };
  for (const groups of [
    [{ ...valid, sourceIds: [] }],
    [{ ...valid, sourceIds: ['a0:e0'] }],
    [{ ...valid, sourceIds: ['invented'] }],
    [{ ...valid, sourceIds: 'a0' }],
    [{ ...valid, workDetails: [{ text: 'nested-private-fixture', sourceIds: ['a0'] }] }],
    [{ ...valid, workDetails: ['nested-private-fixture\n추가 줄'] }],
    [{ ...valid, workDetails: ['가'.repeat(401)] }],
    [{ ...valid, remainingDetails: ['😀'.repeat(401)] }],
    [{ ...valid, remainingDetails: Array<string>(7).fill('확인 대기') }],
    [{ ...valid, workDetails: Array<string>(13).fill('입력 검사 검토') }],
    [{ ...valid, extra: 'nested-private-fixture' }],
    [{ sourceIds: ['a0'], workDetails: [] }],
    [valid, valid],
  ]) {
    const before: number = calls;
    await assert.rejects(() => run(groups), (error: StatusError) => {
      assert.equal(error.status, 502);
      assert.match(error.message, /기존 초안은 유지됩니다/);
      assert.doesNotMatch(error.message, /nested-private-fixture/);
      return true;
    });
    assert.equal(calls, before + 1);
  }
});

test('redacts daily evidence before transmission and rendering without altering authoritative commit identities or note references', async () => {
  const input = {
    start: payload.start, end: payload.end,
    commits: [{ ...payload.commits[0], repository: 'project/fixture@example.invalid', subject: 'Fix apiKey=fixture-subject-private' }],
    notes: { [payload.start]: [
      '이슈: 입력 오류', '해결:', '입력 처리 보완',
      '-----BEGIN PRIVATE KEY-----', 'opaque-fixture-block', '-----END PRIVATE KEY-----',
      '검증: 테스트 2개 통과', '검증: password=fixture-note-private',
      '남은 작업: API_KEY=fixture-remaining-private', '연락: fixture@example.invalid',
      `sk-proj-${'A'.repeat(48)}`,
    ].join('\n') },
  };
  const original = structuredClone(input);
  let sources!: SentSource[];
  let contextRead = false;
  const result = await createDraftGenerator({
    apiKey: 'fixture',
    loadCommitContexts: async (commits) => {
      assert.deepEqual(commits, original.commits);
      contextRead = true;
      return new Map([[`${(commits as CommitRef[])[0].repository}\0${(commits as CommitRef[])[0].hash}`, '입력 처리 변경\nAuthorization: fixture-context-private']]);
    },
    fetchImpl: async (_url, options) => {
      assert(contextRead);
      sources = (JSON.parse((JSON.parse(options!.body as string) as ProviderRequest).input[1].content) as SentInput).sources;
      const notes = sources.filter(source => source.type === 'note');
      return Response.json(completed([{
        date: input.start, title: '입력 처리 보완',
        issueIds: notes.filter(source => source.hint === 'issueIds').map(source => source.id),
        solutionIds: sources.filter(source => source.type === 'commit' || source.hint === 'solutionIds').map(source => source.id),
        verificationIds: notes.filter(source => source.hint === 'verificationIds').map(source => source.id),
        workDetails: [{ text: '입력 오류 처리를 보완함', sourceIds: ['c0'] }],
        remainingDetails: [],
      }]));
    },
  }).generate(input);
  assert.deepEqual(input, original);
  assert.doesNotMatch(JSON.stringify(sources), /fixture-(?:subject|note|remaining|context)-private|opaque-fixture-block|fixture@example\.invalid|sk-proj-A/);
  assert.equal(sources[0].text, '[민감 정보 가능성이 있는 줄 제외]');
  assert.equal(sources[0].repository, 'project/[이메일 제외]');
  assert.match(sources[0].context!, /입력 처리 변경/);
  const notes = sources.filter(source => source.type === 'note');
  assert.deepEqual(notes.map(source => source.line), [1, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.equal(notes.find(source => source.line === 8)!.hint, 'verificationIds');
  assert.equal(notes.find(source => source.line === 9)!.remaining, true);
  for (const line of [4, 5, 6]) assert.equal(notes.find(source => source.line === line)!.text, '[민감 정보 블록 제외]');
  assert.doesNotMatch(JSON.stringify(result), /fixture-(?:subject|note|remaining|context)-private|opaque-fixture-block|fixture@example\.invalid|sk-proj-A/);
  assert.match(result.entries[0].markdown, /테스트 2개 통과/);
  assert.match(result.entries[0].markdown, /메모 2026\.11\.02 7행/);
  assert.match(result.entries[0].markdown, /project\/\[이메일 제외\]/);
});

test('groups related repositories into a work unit with original source evidence only', async () => {
  let requestBody!: ProviderRequest;
  const generator = createDraftGenerator({
    apiKey: 'fixture-secret',
    fetchImpl: async (url, options) => {
      assert.equal(url, 'https://api.openai.com/v1/responses');
      assert.equal(options!.redirect, 'error');
      assert.equal((options!.headers as Record<string, string>).Authorization, 'Bearer fixture-secret');
      requestBody = (JSON.parse(options!.body as string) as ProviderRequest);
      return Response.json(completed());
    },
  });
  const result = await generator.generate(payload);
  assert.equal(requestBody.store, false);
  assert.equal(requestBody.text.format.strict, true);
  assert.equal(requestBody.text.format.type, 'json_schema');
  assert.equal(requestBody.max_output_tokens, 40000);
  assert.doesNotMatch(
    JSON.stringify(requestBody.input),
    /fixture-secret|never-send/,
  );
  assert.equal(result.taskCount, 1);
  assert.equal(result.model, 'gpt-5-mini');
  const text = result.entries[0].markdown;
  for (const expected of [
    '### 요청 처리 개선',
    '- 이슈',
    '- 해결',
    '- 검증',
    '요청 실패',
    'Fix request parsing',
    'project/api · aaaaaaa',
    'project/web · bbbbbbb',
    '테스트 22개 통과',
    '메모 2026.11.02 3행',
  ])
    assert(text.includes(expected));
  assert.doesNotMatch(text, /배포 완료/);
});

test('commit-only generation never invents issue or verification results', async () => {
  const generator = createDraftGenerator({
    apiKey: 'fixture',
    fetchImpl: async () =>
      Response.json(
        completed([
          {
            ...task,
            issueIds: [],
            solutionIds: ['c0', 'c1'],
            verificationIds: [],
          },
        ]),
      ),
  });
  const result = await generator.generate({ ...payload, notes: {} });
  assert.doesNotMatch(result.entries[0].markdown, /^- (이슈|검증)$/m);
  assert.doesNotMatch(
    result.entries[0].markdown,
    /테스트 22개 통과|테스트 통과|배포 완료/,
  );
});

test('the provider contract keeps short titles but permits detailed bounded work reports', async () => {
  const result = await createDraftGenerator({
    apiKey: 'fixture',
    fetchImpl: async (_url, options) => {
      const items = (JSON.parse(options!.body as string) as ProviderRequest).text.format.schema.properties.tasks.items;
      const properties = (items.anyOf?.[0] ?? items).properties;
      const work = (JSON.parse(options!.body as string) as ProviderRequest).text.format.schema.$defs.solution.anyOf[0].properties;
      for (const [field, limit] of [[properties.title, 120], [work.workDetails.items, 400]] as [Schema, number][]) {
        assert.equal(field.minLength, 1);
        assert.equal(field.maxLength, limit);
        const pattern = new RegExp(field.pattern);
        assert(pattern.test('요청 처리 보완'));
        for (const invalid of ['', '  ', '제목\n다음 줄', '제목\u007f'])
          assert(!pattern.test(invalid));
      }
      assert.equal(work.sourceIds.minItems, 1);
      assert.equal(work.workDetails.minItems, 1);
      return Response.json(completed([
        {
          ...task,
          title: '제'.repeat(Math.min(properties.title.maxLength ?? 121, 121)),
          workDetails: Array.from(
            { length: Math.min(work.workDetails.maxItems ?? 13, 13) },
            () => ({ text: '요청 처리 보완', sourceIds: ['c0'] }),
          ),
        },
      ]));
    },
  }).generate(payload);
  assert.equal(result.taskCount, 1);
  assert.equal(result.entries[0].markdown.match(/  - 요청 처리 보완/g)!.length, 12);
});

test('detailed work keeps implementation boundaries, decisions and supported measurements without historical facts', async () => {
  const description = 'gateway.py의 send_batch에서 요청을 묶음별로 분리하고 기존 오류 코드를 유지함. '.repeat(3).trim();
  assert(description.length > 120 && description.length <= 400);
  const details = Array.from({ length: 8 }, (_, index) => ({ text: `${index + 1}. ${description}`, sourceIds: ['c0'] }));
  const result = await createDraftGenerator({ apiKey: 'fixture', fetchImpl: async () => Response.json(completed([{
    ...task, issueIds: [], solutionIds: ['c0'], verificationIds: ['n0'], workDetails: details,
  }])) }).generate({ ...payload, commits: [payload.commits[0]], notes: { [payload.start]: '검증: 로컬 테스트 17개 통과, 외부 연동 미확인' } });
  for (const detail of details) assert(result.entries[0].markdown.includes(detail.text));
  assert.match(result.entries[0].markdown, /로컬 테스트 17개 통과, 외부 연동 미확인/);
  for (const workDetails of [Array<Detail>(13).fill(details[0]), [{ text: '가'.repeat(401), sourceIds: ['c0'] }]])
    await assert.rejects(() => createDraftGenerator({ apiKey: 'fixture', fetchImpl: async () => Response.json(completed([{ ...task, workDetails }])) }).generate(payload), (error: StatusError) => error.status === 502);
});

test('a conversation can retain distinct problem statements without repeating or inventing evidence', async () => {
  const source = { source: 'codex', project: 'project', date: payload.start, title: '입력과 로그 오류 검토',
    text: '사용자: 빈 입력에서 작업이 멈추고 로그에도 원인이 없다. 재시도 범위가 문서와 다르다. 입력 검사를 보완했고 로그 확인은 남았다.' };
  const issues = ['빈 입력에서 작업이 중단됨.', '실패 로그에 원인 위치가 남지 않음.', '재시도 범위가 문서와 달라 확인이 필요함.']
    .map(text => ({ sourceId: 'a0', text, evidenceId: 'a0:e0' }));
  const generate = (conversationIssues: IssueSummary[]) => createDraftGenerator({ apiKey: 'fixture', loadConversationSources: () => [source],
    fetchImpl: async () => Response.json(completed([{ ...task, issueIds: ['a0'], solutionIds: ['a0'], verificationIds: [],
      workDetails: [{ text: '중단 원인을 줄이도록 입력 검사를 보완함.', sourceIds: ['a0'] }],
    }], conversationIssues)),
  }).generate({ ...payload, commits: [], notes: {}, conversationPreviewId: 'e'.repeat(32) });
  const result = await generate(issues.slice(0, 2));
  for (const issue of issues.slice(0, 2)) assert(result.entries[0].markdown.includes(issue.text));
  assert.equal(result.entries[0].markdown.match(/Codex 대화/g)!.length, 1);
  assert((await generate(issues)).entries[0].markdown.includes(issues[2].text));
  await assert.rejects(() => generate([issues[0], issues[0]]), (error: StatusError) => error.status === 502);
  await assert.rejects(() => generate([...issues, { ...issues[0], text: '추가 문제' }]), (error: StatusError) => error.status === 502);
  await assert.rejects(() => generate([{ ...issues[0], evidenceId: 'a1:e0' }]), (error: StatusError) => error.status === 502);
});

test('every provider task variant requires evidence and preserves issue-only and verification-only work', async () => {
  for (const [section, label] of [
    ['issueIds', '이슈'], ['solutionIds', '해결'], ['verificationIds', '검증'],
  ]) {
    const result = await createDraftGenerator({
      apiKey: 'fixture',
      fetchImpl: async (_url, options) => {
        const items = (JSON.parse(options!.body as string) as ProviderRequest).text.format.schema.properties.tasks.items;
        const variants = items.anyOf ?? [items];
        const requiresEvidence = variants.every((variant) =>
          ['issues', 'solutions', 'verificationIds'].some(
            (key) => (variant.properties[key].minItems ?? 0) >= 1,
          ),
        );
        assert(variants.some((variant) => variant.properties[section === 'solutionIds' ? 'solutions' : section === 'issueIds' ? 'issues' : section].minItems === 1));
        return Response.json(completed([
          { ...task, issueIds: [], solutionIds: [], verificationIds: [],
            [section]: requiresEvidence ? ['n0'] : [] },
        ]));
      },
    }).generate({
      ...payload, commits: [], notes: { [payload.start]: `${label}: 확인할 기록` },
    });
    assert.equal(result.taskCount, 1);
    assert.match(result.entries[0].markdown, /확인할 기록/);
  }
});

test('daily drafts follow Notion sections without repeating descriptions or raw commit subjects', async () => {
  const result = await createDraftGenerator({
    apiKey: 'fixture',
    fetchImpl: async () =>
      Response.json(
        completed([
          {
            ...task,
            title: 'API·Web 요청 처리 개선',
            workDetails: [
              {
                text: '빈 요청을 구분하고 재시도 횟수를 제한하도록 수정.',
                sourceIds: ['c0', 'c1', 'n1'],
              },
            ],
          },
        ]),
      ),
  }).generate(payload);
  assert.equal(
    result.entries[0].markdown,
    [
      '### API·Web 요청 처리 개선',
      '- 이슈',
      '  - 요청 실패',
      '- 해결',
      '  - 빈 요청을 구분하고 재시도 횟수를 제한하도록 수정.',
      '- 검증',
      '  - 테스트 22개 통과',
      '- 참고',
      '  - 메모 2026.11.02 1행',
      '  - project/api · aaaaaaa',
      '  - project/web · bbbbbbb',
      '  - 메모 2026.11.02 2행',
      '  - 메모 2026.11.02 3행',
    ].join('\n'),
  );
  assert.doesNotMatch(
    result.entries[0].markdown,
    /Fix request parsing|Update request form|기록 미기재/,
  );
});

test('explicit remaining-work notes preserve status and references without inventing empty sections', async () => {
  let sources!: SentSource[];
  const result = await createDraftGenerator({
    apiKey: 'fixture',
    fetchImpl: async (_url, options) => {
      sources = (JSON.parse((JSON.parse(options!.body as string) as ProviderRequest).input[1].content) as SentInput).sources;
      return Response.json(
        completed([
          {
            ...task,
            title: 'API 후속 확인',
            issueIds: sources.map((source) => source.id),
            solutionIds: [],
            verificationIds: [],
          },
        ]),
      );
    },
  }).generate({
    ...payload,
    commits: [],
    notes: {
      '2026-11-02':
        '남은 작업:\n배포 후 재검증 대기\n남은 범위: 외부 서비스 연동 미검증',
    },
  });
  assert(
    sources.every(
      (source) => source.hint === 'issueIds' && source.remaining === true,
    ),
  );
  assert.equal(
    result.entries[0].markdown,
    [
      '### API 후속 확인',
      '- 남은 작업',
      '  - 배포 후 재검증 대기',
      '  - 외부 서비스 연동 미검증',
      '- 참고',
      '  - 메모 2026.11.02 2행',
      '  - 메모 2026.11.02 3행',
    ].join('\n'),
  );
});

test('remaining-work labels reset at regular sections and date boundaries and cannot become completed work', async () => {
  let sent!: SentSource[];
  const datedTasks = [
    { ...task, issueIds: ['n0'], solutionIds: ['n2'], verificationIds: ['n1'] },
    {
      ...task,
      date: '2026-11-03',
      issueIds: [],
      solutionIds: ['n3'],
      verificationIds: [],
    },
  ];
  const input = {
    ...payload,
    commits: [],
    notes: {
      '2026-11-02':
        '# 남은 작업：\n외부 연동 재확인 대기\n검증:\n타입 검사 통과\n해결: 요청 처리 수정',
      '2026-11-03': '문서 정리',
    },
  };
  const generate = (tasks: TaskFixture[]) =>
    createDraftGenerator({
      apiKey: 'fixture',
      fetchImpl: async (_url, options) => {
        sent = (JSON.parse((JSON.parse(options!.body as string) as ProviderRequest).input[1].content) as SentInput).sources;
        return Response.json(completed(tasks));
      },
    }).generate(input);
  const result = await generate(datedTasks);
  assert.equal(sent[0].remaining, true);
  assert(sent.slice(1).every((source) => source.remaining === undefined));
  assert.match(result.entries[0].markdown, /- 검증\n  - 타입 검사 통과/);
  assert.match(
    result.entries[0].markdown,
    /- 남은 작업\n  - 외부 연동 재확인 대기/,
  );
  assert.doesNotMatch(result.entries[1].markdown, /남은 작업/);
  await assert.rejects(
    () =>
      generate([
        { ...datedTasks[0], issueIds: [], solutionIds: ['n0', 'n2'] },
        datedTasks[1],
      ]),
    (error: StatusError) => error.status === 502,
  );
});

test('rejects invented, omitted, repeated, cross-date sources and commits as verification', async () => {
  const variants = [
    [{ ...task, verificationIds: ['invented'] }],
    [{ ...task, solutionIds: ['c0', 'n1'] }],
    [{ ...task, date: '2026-11-03' }],
    [{ ...task, solutionIds: ['c1', 'n1'], verificationIds: ['c0', 'n2'] }],
    [{ ...task, issueIds: ['n2'], verificationIds: ['n0'] }],
    [{ ...task, title: 'title\n### injected' }],
    [{ ...task, explanation: 'untrusted extra content' }],
    [{ ...task, title: '제'.repeat(121) }],
    [{ ...task, title: '😀'.repeat(121) }],
  ];
  for (const tasks of variants) {
    const generator = createDraftGenerator({
      apiKey: 'fixture',
      fetchImpl: async () => Response.json(completed(tasks)),
    });
    await assert.rejects(
      () => generator.generate(payload),
      (error: StatusError) => error.status === 502,
    );
  }
});

test('validates all input and limits before sending any external request', async () => {
  let calls = 0;
  const generator = createDraftGenerator({
    apiKey: 'fixture',
    fetchImpl: async () => {
      calls++;
      return Response.json(completed());
    },
  });
  const invalid = [
    { ...payload, start: 'invalid' },
    { ...payload, commits: [...payload.commits, payload.commits[0]] },
    { ...payload, notes: { '2026-11-09': 'outside' } },
    { ...payload, notes: { '2026-11-02': 'x'.repeat(12001) } },
    { ...payload, commits: [], notes: {} },
    {
      ...payload,
      commits: [],
      notes: {
        '2026-11-02': Array.from({ length: 61 }, (_, i) => `line ${i}`).join(
          '\n',
        ),
      },
    },
    { ...payload, commits: [], notes: { '2026-11-02': 'x'.repeat(9000) } },
    {
      ...payload,
      commits: [{ ...payload.commits[0], repository: '../escape' }],
    },
  ];
  for (const input of invalid)
    await assert.rejects(
      () => generator.generate(input),
      (error: StatusError) => error.status === 400,
    );
  assert.equal(calls, 0);
});

test('missing key and provider failures are explicit and never expose credentials or raw errors', async () => {
  await assert.rejects(
    () => createDraftGenerator().generate(payload),
    (error: StatusError) => error.status === 503 && /OPENAI_API_KEY/.test(error.message),
  );
  for (const status of [400, 401, 403, 404, 429, 500]) {
    let calls = 0;
    const generator = createDraftGenerator({
      apiKey: 'fixture-secret',
      fetchImpl: async () => {
        calls++;
        return new Response('fixture-secret private-upstream-body', { status });
      },
    });
    await assert.rejects(
      () => generator.generate(payload),
      (error: StatusError) => !/fixture-secret|private-upstream-body/.test(error.message),
    );
    assert.equal(calls, 1);
  }
  const network = createDraftGenerator({
    apiKey: 'fixture-secret',
    fetchImpl: async () => {
      throw new Error('fixture-secret upstream');
    },
  });
  await assert.rejects(
    () => network.generate(payload),
    (error: StatusError) => error.status === 502 && !/fixture-secret/.test(error.message),
  );
});

test('allows a valid AI response after ninety seconds without retrying or including preparation in the provider deadline', async (t) => {
  let clock = 0;
  const deadlines: { controller: AbortController; at: number }[] = [];
  t.mock.method(AbortSignal, 'timeout', (delay: number) => {
    const controller = new AbortController();
    deadlines.push({ controller, at: clock + delay });
    return controller.signal;
  });
  const advance = (delay: number) => {
    clock += delay;
    for (const { controller, at } of deadlines)
      if (clock >= at) controller.abort(new DOMException('fixture-timeout', 'TimeoutError'));
  };
  let calls = 0;
  const generator = createDraftGenerator({ apiKey: 'fixture',
    loadCommitContexts: async commits => {
      advance(45000);
      return new Map((commits as CommitRef[]).map(commit => [`${commit.repository}\0${commit.hash}`, '']));
    },
    // The destructured init parameter is required here, so the fake is cast to fetch's type.
    fetchImpl: (async (_url: unknown, { signal }: RequestInit) => {
      calls++;
      advance(210000);
      signal!.throwIfAborted();
      return Response.json(completed());
    }) as typeof fetch,
  });
  assert.equal((await generator.generate(payload)).taskCount, 1);
  assert.equal(calls, 1);
});

test('timeouts before headers and during the body are reported safely and release the generation lock', async (t) => {
  let controller!: AbortController;
  t.mock.method(AbortSignal, 'timeout', () => {
    controller = new AbortController();
    return controller.signal;
  });
  for (const stage of ['headers', 'body']) {
    let calls = 0;
    const abort = () => {
      controller.abort(new DOMException('fixture-private-timeout', 'TimeoutError'));
      throw new DOMException('fixture-private-body', 'AbortError');
    };
    const generator = createDraftGenerator({ apiKey: 'fixture', fetchImpl: async () => {
      calls++;
      if (calls > 1) return Response.json(completed());
      if (stage === 'headers') abort();
      // A partial Response: the server only reads ok and json() here.
      return { ok: true, json: async () => abort() } as unknown as Response;
    } });
    await assert.rejects(() => generator.generate(payload), (error: StatusError) => {
      assert.equal(error.status, 504);
      assert.match(error.message, /AI 응답 시간이 초과.*기존 초안은 유지/);
      assert.doesNotMatch(error.message, /fixture-private/);
      return true;
    });
    assert.equal(calls, 1);
    assert.equal((await generator.generate(payload)).taskCount, 1);
    assert.equal(calls, 2);
  }
});

test('rejects incomplete, refused and malformed output without applying a partial draft', async () => {
  for (const response of [
    { status: 'incomplete', output: [] },
    {
      status: 'completed',
      output: [
        {
          type: 'message',
          content: [{ type: 'refusal', refusal: 'private refusal' }],
        },
      ],
    },
    {
      status: 'completed',
      output: [
        {
          type: 'message',
          content: [{ type: 'output_text', text: 'not json' }],
        },
      ],
    },
    { status: 'completed', output: [] },
    { status: 'completed', output: [{ type: 'message', content: [null] }] },
    completed([]),
  ]) {
    const generator = createDraftGenerator({
      apiKey: 'fixture',
      fetchImpl: async () => Response.json(response),
    });
    await assert.rejects(
      () => generator.generate(payload),
      (error: StatusError) => error.status === 502 && !/private refusal/.test(error.message),
    );
  }
});

test('serializes paid generation requests and releases the lock after failure', async () => {
  let finish!: () => void;
  let fail = false;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const generator = createDraftGenerator({
    apiKey: 'fixture',
    fetchImpl: async () => {
      await pending;
      if (fail) throw new Error('fixture failure');
      return Response.json(completed());
    },
  });
  const first = generator.generate(payload);
  await assert.rejects(
    () => generator.generate(payload),
    (error: StatusError) => error.status === 409,
  );
  finish();
  await first;
  fail = true;
  await assert.rejects(
    () => generator.generate(payload),
    (error: StatusError) => error.status === 502,
  );
  fail = false;
  assert.equal((await generator.generate(payload)).taskCount, 1);
});

test('note-only drafts preserve section headings and original line references across dates', async () => {
  const generator = createDraftGenerator({
    apiKey: 'fixture',
    fetchImpl: async () =>
      Response.json(
        completed([
          {
            ...task,
            date: '2026-11-03',
            title: '후속 확인',
            issueIds: [],
            solutionIds: [],
            verificationIds: ['n3'],
          },
          {
            ...task,
            title: '입력 수정',
            issueIds: ['n0'],
            solutionIds: ['n1'],
            verificationIds: ['n2'],
          },
        ]),
      ),
  });
  const result = await generator.generate({
    ...payload,
    commits: [],
    notes: {
      '2026-11-03': '검증: 후속 확인 완료',
      '2026-11-02':
        '# 이슈\n- 요청 실패\n\n해결\n* 입력 수정\n검증:\n테스트 미실행',
    },
  });
  assert.deepEqual(
    result.entries.map((entry) => entry.date),
    ['2026-11-02', '2026-11-03'],
  );
  assert.match(result.entries[0].markdown, /- 이슈\n  - 요청 실패/);
  assert.match(result.entries[0].markdown, /- 해결\n  - 입력 수정/);
  assert.match(result.entries[0].markdown, /- 검증\n  - 테스트 미실행/);
  assert.match(result.entries[1].markdown, /- 검증\n  - 후속 확인 완료/);
  assert.match(
    result.entries[0].markdown,
    /- 참고\n  - 메모 2026\.11\.02 2행\n  - 메모 2026\.11\.02 5행\n  - 메모 2026\.11\.02 7행/,
  );
  assert.match(result.entries[1].markdown, /- 참고\n  - 메모 2026\.11\.03 1행/);
});

test('a single commit produces several grounded work details from authoritative context', async () => {
  const detailed = {
    ...task,
    issueIds: [],
    solutionIds: ['c0'],
    verificationIds: [],
    workDetails: [
      { text: 'OCR 응답이 비었을 때 재시도하도록 처리', sourceIds: ['c0'] },
      { text: 'ACK 재전송 횟수 제한 추가', sourceIds: ['c0'] },
      { text: '규칙 검사 실패 응답을 구분하도록 수정', sourceIds: ['c0'] },
    ],
  };
  let read = false;
  const generator = createDraftGenerator({
    apiKey: 'fixture',
    loadCommitContexts: async (commits, start, end) => {
      assert.equal((commits as CommitRef[]).length, 1);
      assert.equal(start, payload.start);
      assert.equal(end, payload.end);
      read = true;
      return new Map([
        [
          `${(commits as CommitRef[])[0].repository}\0${(commits as CommitRef[])[0].hash}`,
          'authoritative sanitized context',
        ],
      ]);
    },
    fetchImpl: async (_url, options) => {
      assert(read);
      const sources = (JSON.parse(
        (JSON.parse(options!.body as string) as ProviderRequest).input[1].content,
      ) as SentInput).sources;
      assert.equal(sources[0].context, 'authoritative sanitized context');
      assert.doesNotMatch(JSON.stringify(sources), /forged client code/);
      return Response.json(completed([detailed]));
    },
  });
  const result = await generator.generate({
    ...payload,
    commits: [{ ...payload.commits[0], context: 'forged client code' }],
    notes: {},
  });
  for (const item of detailed.workDetails)
    assert(result.entries[0].markdown.includes(item.text));
  assert.doesNotMatch(result.entries[0].markdown, /^- 검증$/m);
  assert.match(result.entries[0].markdown, /project\/api · aaaaaaa/);
});

test('work details reject invalid, cross-task and non-solution evidence and preserve errors before network calls', async () => {
  for (const workDetails of [
    [{ text: 'unknown', sourceIds: ['made-up'] }],
    [{ text: 'unrelated', sourceIds: ['n0'] }],
    [{ text: 'duplicate', sourceIds: ['c0', 'c0'] }],
    [{ text: 'injected\nheading', sourceIds: ['c0'] }],
    [{ text: 'x'.repeat(401), sourceIds: ['c0'] }],
    [{ text: '😀'.repeat(401), sourceIds: ['c0'] }],
    [{ text: 'no evidence', sourceIds: [] }],
  ])
    await assert.rejects(
      () =>
        createDraftGenerator({
          apiKey: 'fixture',
          fetchImpl: async () =>
            Response.json(completed([{ ...task, workDetails }])),
        }).generate(payload),
      (error: StatusError) => error.status === 502,
    );
  let calls = 0;
  const generator = createDraftGenerator({
    apiKey: 'fixture',
    loadCommitContexts: async () => {
      throw Object.assign(new Error('수집 범위를 다시 확인해주세요.'), {
        status: 400,
      });
    },
    fetchImpl: async () => {
      calls++;
      return Response.json(completed());
    },
  });
  await assert.rejects(
    () => generator.generate(payload),
    (error: StatusError) => error.status === 400,
  );
  assert.equal(calls, 0);
});

test('work-detail evidence is restricted to actual eligible source IDs after conversation loading', async () => {
  let format!: Schema;
  let sources!: SentSource[];
  const generator = createDraftGenerator({
    apiKey: 'fixture',
    loadConversationSources: () => [{ source: 'kiro', project: 'project', title: '입력 오류 검토', date: payload.start, text: '사용자: 입력 오류 처리를 검토함.' }],
    fetchImpl: async (_url, options) => {
      const body = (JSON.parse(options!.body as string) as ProviderRequest);
      format = body.text.format.schema;
      sources = (JSON.parse(body.input[1].content) as SentInput).sources;
      if (sources.length === 1 && sources[0].hint === 'verificationIds')
        return Response.json(completed([{ ...task, issueIds: [], solutionIds: [], verificationIds: ['n0'] }]));
      return Response.json(completed([{ ...task,
        solutionIds: ['c0', 'c1', 'n1', 'a0'],
        workDetails: [{ text: '입력 오류 처리를 검토함.', sourceIds: ['c0', 'c1', 'a0'] }],
      }]));
    },
  });
  await generator.generate({ ...payload, conversationPreviewId: 'd'.repeat(32) });
  for (const variant of format.properties.tasks.items.anyOf) {
    const fields = variant.properties;
    const resolve = (value: Schema) => value.$ref ? format.$defs[value.$ref.split('/').at(-1)!] : value;
    const allowed = resolve(format.$defs.solution.anyOf[0].properties.sourceIds.items).enum;
    assert.deepEqual(allowed, ['c0', 'c1', 'n1', 'a0']);
    assert(!allowed.includes('a0:e0'));
    assert(!allowed.includes('n0'));
    assert(!allowed.includes('n2'));
    assert.equal(fields.solutions.items.$ref, '#/$defs/solution');
    assert.deepEqual(resolve(fields.verificationIds.items).enum, sources.map(source => source.id));
  }
  const firstSchema = format;
  await generator.generate({ ...payload, commits: [], notes: { [payload.start]: '검증: 테스트 미실행' } });
  assert.deepEqual(firstSchema.$defs.sourceId.enum, ['c0', 'c1', 'n0', 'n1', 'n2', 'a0']);
  for (const variant of format.properties.tasks.items.anyOf)
    assert.equal(variant.properties.solutions.maxItems, 0);
});

test('daily provider schema requires Korean prose while retaining English identifiers and source IDs', async () => {
  const result = await createDraftGenerator({ apiKey: 'fixture', fetchImpl: async (_url, options) => {
    const body = (JSON.parse(options!.body as string) as ProviderRequest);
    const format = body.text.format.schema;
    const prose = [
      format.properties.tasks.items.anyOf[0].properties.title,
      ...format.$defs.issue.anyOf.map(variant => variant.properties.summaries.items.properties.text),
      format.properties.tasks.items.anyOf[0].properties.remainingDetails.items.properties.text,
      ...format.$defs.solution.anyOf.flatMap(variant => [variant.properties.workDetails.items, variant.properties.remainingDetails.items]),
    ];
    for (const field of prose) {
      const pattern = new RegExp(field.pattern);
      assert(pattern.test('worker: OCR 요청의 TimeoutError 처리 보완'));
      assert(!pattern.test('worker: Improve request handling'));
      assert(!pattern.test('Improve request handling.'));
    }
    assert.deepEqual(format.$defs.sourceId.enum, ['c0', 'c1', 'n0', 'n1', 'n2']);
    return Response.json(completed([{ ...task, title: 'worker: OCR 요청 처리 보완',
      workDetails: [{ text: 'OCR 요청의 TimeoutError 처리 방식을 검토함.', sourceIds: ['c0', 'c1', 'n1'] }],
    }]));
  } }).generate(payload);
  assert.match(result.entries[0].markdown, /OCR 요청의 TimeoutError 처리/);
});

test('English-only generated titles and prose never replace the previous draft or trigger another paid call', async () => {
  const source = { source: 'codex', project: 'project', date: payload.start, title: '입력 오류 검토', text: '사용자: 빈 입력에서 오류가 생겨 검사 기준을 논의함. 외부 확인은 남아 있음.' };
  const grounded = { ...task, issueIds: ['a0'], solutionIds: ['a0'], verificationIds: [],
    workDetails: [{ text: '빈 입력을 구분하는 검사 기준을 논의함.', sourceIds: ['a0'] }],
    remainingDetails: [{ text: '외부 동작 확인이 남아 있음.', sourceIds: ['a0'] }],
  };
  const issue = { sourceId: 'a0', text: '빈 입력에서 오류가 발생함.', evidenceId: 'a0:e0' };
  for (const [unit, problems] of [
    [{ ...grounded, title: 'worker: Improve request handling' }, [issue]],
    [grounded, [{ ...issue, text: 'Empty input causes a failure.' }]],
    [{ ...grounded, workDetails: [{ text: 'Discussed the input validation criteria.', sourceIds: ['a0'] }] }, [issue]],
    [{ ...grounded, remainingDetails: [{ text: 'External verification is pending.', sourceIds: ['a0'] }] }, [issue]],
  ] as [TaskFixture, IssueSummary[]][]) {
    let calls = 0;
    await assert.rejects(() => createDraftGenerator({ apiKey: 'fixture', loadConversationSources: () => [source],
      fetchImpl: async () => { calls++; return Response.json(completed([unit], problems)); },
    }).generate({ ...payload, commits: [], notes: {}, conversationPreviewId: 'd'.repeat(32) }), (error: StatusError) => {
      assert.equal(error.status, 502);
      assert.match(error.message, /한국어.*기존 초안은 유지됩니다/);
      assert.doesNotMatch(error.message, /Empty input|Discussed|External verification|Improve request/);
      return true;
    });
    assert.equal(calls, 1);
  }
});

test('Unicode work descriptions, titles and conversation issues follow the schema character limit', async () => {
  const text = '검' + '😀'.repeat(399);
  const result = await createDraftGenerator({
    apiKey: 'fixture',
    loadConversationSources: () => [{ source: 'codex', project: 'project', title: '입력 오류 검토', date: payload.start, text: '사용자: 입력 오류의 원인을 검토함.' }],
    fetchImpl: async () => Response.json(completed([{
      ...task, title: '업' + '😀'.repeat(119), issueIds: ['a0'], solutionIds: ['c0'], verificationIds: [],
      workDetails: [{ text, sourceIds: ['c0'] }],
    }], [{ sourceId: 'a0', text, evidenceId: 'a0:e0' }])),
  }).generate({ ...payload, commits: [payload.commits[0]], notes: {}, conversationPreviewId: 'd'.repeat(32) });
  assert(result.entries[0].markdown.includes(text));
});

test('work-detail validation identifies the failure without exposing response content or retrying', async () => {
  const cases: [Detail, RegExp][] = [
    [{ text: 'fixture-private-value', sourceIds: ['c0'], extra: true }, /형식/],
    [{ text: '가'.repeat(401), sourceIds: ['c0'] }, /400자/],
    [{ text: '😀'.repeat(401), sourceIds: ['c0'] }, /400자/],
    [{ text: 'fixture-private-value\n추가 줄', sourceIds: ['c0'] }, /문장/],
    [{ text: 'fixture-private-value', sourceIds: [] }, /근거가 없거나/],
    [{ text: 'fixture-private-value', sourceIds: ['a0:e0'] }, /해결 근거와 연결/],
  ];
  for (const [detail, message] of cases) {
    let calls = 0;
    await assert.rejects(() => createDraftGenerator({
      apiKey: 'fixture', fetchImpl: async () => {
        calls++;
        return Response.json(completed([{ ...task, workDetails: [detail] }]));
      },
    }).generate(payload), (error: StatusError) => {
      assert.equal(error.status, 502);
      assert.match(error.message, message);
      assert.match(error.message, /기존 초안은 유지됩니다/);
      assert(!error.message.includes('fixture-private-value'));
      return true;
    });
    assert.equal(calls, 1);
  }
});

test('conversation generation preserves full daily texts beyond the former individual and total limits', async () => {
  const sources = Array.from({ length: 14 }, (_, index) => ({
    source: 'kiro', project: 'project', title: '입력 조건 검토',
    date: `2026-11-${String(index % 7 + 2).padStart(2, '0')}`,
    text: '가'.repeat(index < 10 ? 4286 : 4285),
  }));
  const tasks = Array.from({ length: 7 }, (_, day) => {
    const ids = [`a${day}`, `a${day + 7}`];
    return { ...task, date: sources[day].date, issueIds: [], verificationIds: [],
      solutionIds: ids, workDetails: [{ text: '입력 조건을 검토함.', sourceIds: ids }] };
  });
  let calls = 0;
  const generator = createDraftGenerator({
    apiKey: 'fixture', loadConversationSources: () => sources,
    fetchImpl: async (_url, options) => {
      calls++;
      const sent = (JSON.parse((JSON.parse(options!.body as string) as ProviderRequest).input[1].content) as SentInput).sources;
      for (const [index, item] of sent.entries()) assert.equal(item.evidence.map(part => part.text).join(''), sources[index].text);
      assert.equal(sent.flatMap(item => item.evidence).reduce((sum, part) => sum + part.text.length, 0),
        sources.reduce((sum, item) => sum + item.text.length, 0));
      return Response.json(completed(tasks));
    },
  });
  const input = { ...payload, end: '2026-11-08', commits: [], notes: {}, conversationPreviewId: 'd'.repeat(32) };
  assert.equal((await generator.generate(input)).entries.length, 7);
  sources[0].text += '가';
  assert.equal((await generator.generate(input)).entries.length, 7);
  assert.equal(calls, 2);
  sources[0].text = '첫 작업. ' + '가'.repeat(21600) + '중간 판단 보존. ' + '나'.repeat(21600) + '마지막 작업.';
  assert.equal((await generator.generate(input)).entries.length, 7);
  assert.equal(calls, 3);
  sources[0].text = ' ';
  await assert.rejects(() => generator.generate(input), (error: StatusError) => error.status === 400 && /미리보기 자료/.test(error.message));
  assert.equal(calls, 3);
});

test('twenty conversations across a full week support 140 daily sources and 420 distinct problem summaries', async () => {
  const sources = Array.from({ length: 140 }, (_, index) => ({
    source: 'kiro', project: 'project', title: '입력 조건 검토',
    date: `2026-11-${String(index % 7 + 2).padStart(2, '0')}`,
    text: '사용자: 빈 입력 처리와 예외 로그, 재시도 범위의 확인이 필요함.',
  }));
  const tasks = Array.from({ length: 7 }, (_, day) => ({
    ...task, date: sources[day].date, solutionIds: [], verificationIds: [],
    issueIds: sources.flatMap((_, index) => index % 7 === day ? [`a${index}`] : []),
  }));
  const issues = sources.flatMap((_, index) => ['빈 입력의 처리가 필요함.', '예외 로그 확인이 필요함.', '재시도 범위 확인이 필요함.']
    .map(text => ({ sourceId: `a${index}`, text, evidenceId: `a${index}:e0` })));
  const generator = createDraftGenerator({
    apiKey: 'fixture', loadConversationSources: () => sources,
    fetchImpl: async (_url, options) => {
      const variants = (JSON.parse(options!.body as string) as ProviderRequest).text.format.schema.$defs.issue.anyOf;
      assert.equal(variants.length, 140);
      assert(variants.every(variant => variant.properties.summaries.maxItems === 3));
      return Response.json(completed(tasks, issues));
    },
  });
  const result = await generator.generate({ ...payload, end: '2026-11-08', commits: [], notes: {}, conversationPreviewId: 'd'.repeat(32) });
  assert.equal(result.entries.length, 7);
});

test('pending-only conversations remain visible without inventing completed work or triggering missing-coverage errors', async () => {
  for (const provider of ['codex', 'kiro', 'claude']) {
    let calls = 0;
    const run = (remainingDetails: Detail[]) => createDraftGenerator({ apiKey: 'fixture',
      loadConversationSources: () => [{ source: provider, project: 'project', date: payload.start,
        title: '후속 확인', text: '사용자: 외부 연동 확인은 아직 하지 못했고 다음 작업으로 남아 있음.' }],
      fetchImpl: async () => { calls++; return Response.json(completed([{
        ...task, issueIds: [], solutionIds: ['a0'], verificationIds: [], workDetails: [], remainingDetails,
      }])); },
    }).generate({ ...payload, commits: [], notes: {}, conversationPreviewId: 'e'.repeat(32) });
    const result = await run([{ text: '외부 연동 확인이 남아 있음.', sourceIds: ['a0'] }]);
    assert.match(result.entries[0].markdown, /- 남은 작업\n  - 외부 연동 확인이 남아 있음\./);
    assert.doesNotMatch(result.entries[0].markdown, /^- (해결|검증)$|사용자:/m);
    assert.equal(calls, 1);
    await assert.rejects(() => run([]), (error: StatusError) => error.status === 502 && /대화 1개/.test(error.message));
    assert.equal(calls, 2);
  }
});

test('only context-free commits and eligible notes can omit solution descriptions after authoritative loading', async () => {
  await createDraftGenerator({ apiKey: 'fixture', fetchImpl: async (_url, options) => {
    assert.deepEqual((JSON.parse(options!.body as string) as ProviderRequest).text.format.schema.$defs.fallbackSourceId.enum, ['c0', 'c1', 'n1']);
    return Response.json(completed());
  } }).generate(payload);
  const run = (workDetails: Detail[], inspect?: boolean, remainingDetails: Detail[] = []) => createDraftGenerator({ apiKey: 'fixture',
    loadCommitContexts: async () => new Map(payload.commits.map((commit, index) => [`${commit.repository}\0${commit.hash}`, index ? '' : '입력 처리를 변경함.'])),
    loadConversationSources: () => [{ source: 'kiro', project: 'project', date: payload.start, title: '입력 처리 논의', text: '사용자: 입력 처리를 검토함.' }],
    fetchImpl: async (_url, options) => {
      const format = (JSON.parse(options!.body as string) as ProviderRequest).text.format.schema;
      if (inspect) {
        assert.deepEqual(format.$defs.fallbackSourceId.enum, ['c1', 'n1']);
        for (const variant of format.$defs.solution.anyOf) {
          const fields = variant.properties;
          const ids = format.$defs[fields.sourceIds.items.$ref.split('/').at(-1)!].enum;
          if (fields.remainingDetails.maxItems > 0) assert.deepEqual(ids, ['a0']);
          if (ids.includes('c0')) assert.equal(fields.remainingDetails.maxItems, 0);
        }
      }
      return Response.json(completed([{ ...task, solutionIds: [...task.solutionIds, 'a0'], workDetails, remainingDetails }]));
    },
  }).generate({ ...payload, conversationPreviewId: 'e'.repeat(32) });
  assert.equal((await run([{ text: '입력 처리를 변경하고 관련 방안을 검토함.', sourceIds: ['c0', 'a0'] }], true)).taskCount, 1);
  const mixed = await run([{ text: '입력 처리를 변경함.', sourceIds: ['c0'] }], true,
    [{ text: '후속 입력 처리 검토가 남아 있음.', sourceIds: ['a0'] }]);
  assert.match(mixed.entries[0].markdown, /- 남은 작업/);
  assert.doesNotMatch(mixed.entries[0].markdown, /사용자:/);
  for (const [ids, counts] of [[['a0'], /커밋 1개.*대화 0개/], [['c0'], /커밋 0개.*대화 1개/], [[], /커밋 1개.*대화 1개/]] as [string[], RegExp][]) {
    const workDetails = ids.length ? [{ text: '입력 처리를 검토함.', sourceIds: ids }] : [];
    await assert.rejects(() => run(workDetails), (error: StatusError) => {
      assert.equal(error.status, 502);
      assert.match(error.message, counts);
      assert.match(error.message, /기존 초안은 유지됩니다/);
      assert.doesNotMatch(error.message, /project|입력 처리를/);
      return true;
    });
  }
});

test('conversation-only drafts use the frozen server preview and never treat AI statements as verification', async () => {
  const previewId = 'd'.repeat(32);
  const sources = [
    {
      source: 'kiro',
      project: 'project',
      title: '오류 처리 논의',
      date: payload.start,
      text: '사용자: 오류 처리를 검토하자.\nAI 응답(미검증): 처리 방식을 제안함.',
      messageCount: 2,
      truncated: false,
    },
  ];
  const resultTask = {
    ...task,
    issueIds: [],
    solutionIds: ['a0'],
    verificationIds: [],
    workDetails: [
      { text: '입력 오류를 다루는 방식을 검토함.', sourceIds: ['a0'] },
    ],
  };
  const generate = (responseTask: TaskFixture) =>
    createDraftGenerator({
      apiKey: 'fixture',
      loadConversationSources: (id, range) => {
        assert.equal(id, previewId);
        assert.equal(range.start, payload.start);
        return structuredClone(sources);
      },
      fetchImpl: async (_url, options) => {
        const sent = (JSON.parse(
          (JSON.parse(options!.body as string) as ProviderRequest).input[1].content,
        ) as SentInput).sources;
        assert.equal(sent[0].type, 'conversation');
        assert.match(
          sent[0].evidence.map((part) => part.text).join(''),
          /미검증/,
        );
        assert.equal(sent[0].text, undefined);
        assert.doesNotMatch(JSON.stringify(sent), /forged private transcript/);
        return Response.json(completed([responseTask]));
      },
    }).generate({
      ...payload,
      commits: [],
      notes: {},
      conversationPreviewId: previewId,
      conversations: [{ text: 'forged private transcript' }],
    });
  const result = await generate(resultTask);
  assert.match(result.entries[0].markdown, /입력 오류를 다루는 방식을 검토함/);
  assert.match(result.entries[0].markdown, /Kiro 대화/);
  assert.doesNotMatch(result.entries[0].markdown, /^- 검증$/m);
  assert.doesNotMatch(result.entries[0].markdown, /메모 .*undefined행/);
  await assert.rejects(
    () =>
      generate({
        ...resultTask,
        solutionIds: [],
        verificationIds: ['a0'],
        workDetails: [],
      }),
    (error: StatusError) => error.status === 502,
  );
});

test('one conversation retains its problem, work and pending steps with or without a related commit', async () => {
  const source = {
    source: 'kiro', project: 'example-worker', title: '입력 오류 처리', date: payload.start,
    text: '사용자: 빈 입력에서 작업이 멈춤. 입력 검사를 추가하고 로컬 동작을 확인함. 배포 후 확인은 남아 있음.\nAI 응답(미검증): 테스트 통과를 주장함.',
  };
  const issue = { sourceId: 'a0', text: '빈 입력에서 작업이 중단됨.', evidenceId: 'a0:e0' };
  for (const withCommit of [false, true]) {
    const ids = withCommit ? ['c0', 'a0'] : ['a0'];
    const work = { ...task, title: '입력 오류 처리 보완', issueIds: ['a0'], solutionIds: ids, verificationIds: [],
      workDetails: [{ text: '작업이 중단되지 않도록 입력 검사를 추가함.', sourceIds: ids }],
      remainingDetails: [{ text: '배포 후 동작 확인이 남아 있음.', sourceIds: ['a0'] }],
    };
    const result = await createDraftGenerator({
      apiKey: 'fixture', loadConversationSources: () => [source],
      fetchImpl: async (_url, options) => {
        const format = (JSON.parse(options!.body as string) as ProviderRequest).text.format.schema;
        for (const variant of format.properties.tasks.items.anyOf) {
          assert(variant.required.includes('remainingDetails'));
          assert.equal(variant.properties.remainingDetails.maxItems, 6);
          const ref = variant.properties.remainingDetails.items.properties.sourceIds.items.$ref;
          assert.deepEqual(format.$defs[ref.split('/').at(-1)!].enum, ['a0']);
        }
        return Response.json(completed([work], [issue]));
      },
    }).generate({ ...payload, commits: withCommit ? [payload.commits[0]] : [], notes: {}, conversationPreviewId: 'e'.repeat(32) });
    assert.equal(result.taskCount, 1);
    const text = result.entries[0].markdown;
    assert.match(text, /- 이슈\n  - 빈 입력에서 작업이 중단됨\./);
    assert.match(text, /- 해결\n  - 작업이 중단되지 않도록 입력 검사를 추가함\./);
    assert.match(text, /- 남은 작업\n  - 배포 후 동작 확인이 남아 있음\./);
    assert.equal(text.match(/Kiro 대화/g)!.length, 1);
    assert.doesNotMatch(text, /테스트 통과|^- 검증$/m);
  }
});

test('conversation reuse is limited to issue and solution within the same task and pending details require assigned conversation sources', async () => {
  const sources = [payload.start, '2026-11-03'].map(date => ({ source: 'codex', project: 'project', title: '입력 오류 검토', date,
    text: '사용자: 입력 오류가 있음. 처리 방안을 검토함. 외부 확인은 남음.' }));
  const issue = { sourceId: 'a0', text: '입력 오류가 발생함.', evidenceId: 'a0:e0' };
  const mixed = { ...task, issueIds: ['a0'], solutionIds: ['c0', 'n0', 'a0'], verificationIds: [],
    workDetails: [{ text: '입력 처리를 검토함.', sourceIds: ['a0'] }], remainingDetails: [],
  };
  const later = { ...task, date: '2026-11-03', issueIds: [], solutionIds: ['a1'], verificationIds: [],
    workDetails: [{ text: '후속 처리를 검토함.', sourceIds: ['a1'] }], remainingDetails: [],
  };
  const generate = (tasks: TaskFixture[]) => createDraftGenerator({ apiKey: 'fixture', loadConversationSources: () => sources,
    fetchImpl: async () => Response.json(completed(tasks, [issue])),
  }).generate({ ...payload, commits: [payload.commits[0]], notes: { [payload.start]: '처리 방안 검토' }, conversationPreviewId: 'e'.repeat(32) });
  assert.equal((await generate([mixed, later])).taskCount, 2);
  for (const detail of [
    { text: '남은 확인', sourceIds: ['c0'] },
    { text: '남은 확인', sourceIds: ['n0'] },
    { text: '남은 확인', sourceIds: ['a1'] },
    { text: '남은 확인', sourceIds: ['a0:e0'] },
    { text: '남은 확인', sourceIds: [] },
    { text: '가'.repeat(401), sourceIds: ['a0'] },
    { text: '줄\n추가', sourceIds: ['a0'] },
    { text: '남은 확인', sourceIds: ['a0'], extra: true },
  ]) await assert.rejects(() => generate([{ ...mixed, remainingDetails: [detail] }, later]), (error: StatusError) => error.status === 502);
  for (const changed of [
    { ...mixed, issueIds: ['a0', 'c0'] },
    { ...mixed, remainingDetails: Array<Detail>(7).fill({ text: '남은 확인', sourceIds: ['a0'] }) },
  ]) await assert.rejects(() => generate([changed, later]), (error: StatusError) => error.status === 502);
  // A task whose only evidence was already rendered by an earlier task has nothing to reference.
  await assert.rejects(() => generate([mixed, { ...mixed, issueIds: [], solutionIds: ['a0'] }, later]), (error: StatusError) => error.status === 502);
});

test('a source cited again after its first use is rendered once without duplicate lines or references', async () => {
  const sources = [{ source: 'codex', project: 'project', title: '입력 오류 검토', date: payload.start,
    text: '사용자: 입력 오류가 있음. 처리 방안을 검토함.' }];
  const issue = { sourceId: 'a0', text: '입력 오류가 발생함.', evidenceId: 'a0:e0' };
  const base = { ...task, issueIds: ['a0'], solutionIds: ['c0', 'n0', 'a0'], verificationIds: [],
    workDetails: [{ text: '입력 처리를 검토함.', sourceIds: ['a0'] }], remainingDetails: [],
  };
  const generate = (tasks: TaskFixture[]) => createDraftGenerator({ apiKey: 'fixture', loadConversationSources: () => sources,
    fetchImpl: async () => Response.json(completed(tasks, [issue])),
  }).generate({ ...payload, commits: [payload.commits[0], payload.commits[1]], notes: { [payload.start]: '처리 방안 검토' }, conversationPreviewId: 'e'.repeat(32) });
  const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;
  // Conversation cited in verification after issue: not a verification line, one reference.
  let text = (await generate([{ ...base, solutionIds: ['c0', 'c1', 'n0', 'a0'], verificationIds: ['a0'] }])).entries[0].markdown;
  assert.equal(count(text, /입력 오류가 발생함\./g), 1);
  assert.equal(count(text, /입력 처리를 검토함\./g), 1);
  assert.equal(count(text, /Codex 대화/g), 1);
  assert.doesNotMatch(text, /^- 검증$/m);
  // Note cited first as an issue is not repeated under solutions.
  text = (await generate([{ ...base, issueIds: ['a0', 'n0'], solutionIds: ['c0', 'c1', 'n0', 'a0'] }])).entries[0].markdown;
  assert.equal(count(text, /처리 방안 검토/g), 1);
  assert.equal(count(text.match(/- 참고\n[\s\S]*/)![0], /메모/g), 1);
  // The same source repeated inside one section is kept once.
  // A repeated issue entry for one conversation (distinct summaries) renders both summaries and one reference.
  const repeatedIssue = JSON.parse(JSON.stringify(completed([{ ...base, solutionIds: ['c0', 'c1', 'n0', 'a0'] }], [issue]))) as ProviderResponse;
  const raw = JSON.parse(repeatedIssue.output[1].content[0].text) as { tasks: { issues: unknown[] }[] };
  raw.tasks[0].issues.push({ sourceId: 'a0', summaries: [{ text: '다른 입력 문제도 있었음.', evidenceId: 'a0:e0' }] });
  repeatedIssue.output[1].content[0].text = JSON.stringify(raw);
  text = (await createDraftGenerator({ apiKey: 'fixture', loadConversationSources: () => sources,
    fetchImpl: async () => Response.json(repeatedIssue),
  }).generate({ ...payload, commits: [payload.commits[0], payload.commits[1]], notes: { [payload.start]: '처리 방안 검토' }, conversationPreviewId: 'e'.repeat(32) })).entries[0].markdown;
  assert.equal(count(text, /입력 오류가 발생함\./g), 1);
  assert.equal(count(text, /다른 입력 문제도 있었음\./g), 1);
  assert.equal(count(text, /Codex 대화/g), 1);
  // A commit repeated inside solutions, across or within groups, renders once with one reference.
  for (const solutionIds of [['c0', 'c0', 'c1', 'n0', 'a0'], ['c0', 'c1', 'c0', 'n0', 'a0']]) {
    text = (await generate([{ ...base, solutionIds }])).entries[0].markdown;
    assert.equal(count(text, /Fix request parsing/g), 1);
    assert.equal(count(text.match(/- 참고\n[\s\S]*/)![0], /project\/api/g), 1);
  }
});

test('a later task skips sources used earlier together with details citing only them', async () => {
  const sources = [{ source: 'codex', project: 'project', title: '입력 오류 검토', date: payload.start,
    text: '사용자: 입력 오류가 있음. 처리 방안을 검토함.' }];
  const issue = { sourceId: 'a0', text: '입력 오류가 발생함.', evidenceId: 'a0:e0' };
  const first = { ...task, title: '첫 업무', issueIds: ['a0'], solutionIds: ['c0', 'a0'], verificationIds: [],
    workDetails: [{ text: '입력 처리를 검토함.', sourceIds: ['a0'] }], remainingDetails: [] };
  const second = { ...task, title: '둘째 업무', issueIds: [], solutionIds: ['c1', 'a0'], verificationIds: [],
    workDetails: [{ text: '입력 처리를 검토함.', sourceIds: ['a0'] }, { text: '요청 양식을 고침.', sourceIds: ['c1'] }],
    remainingDetails: [{ text: '배포 후 확인이 남음.', sourceIds: ['a0'] }] };
  const generate = (tasks: TaskFixture[]) => createDraftGenerator({ apiKey: 'fixture', loadConversationSources: () => sources,
    fetchImpl: async () => Response.json(completed(tasks, [issue])),
  }).generate({ ...payload, notes: {}, conversationPreviewId: 'e'.repeat(32) });
  const text = (await generate([first, second])).entries[0].markdown;
  assert.equal(text.match(/입력 처리를 검토함\./g)!.length, 1);
  assert.doesNotMatch(text, /배포 후 확인이 남음/);
  assert.match(text, /요청 양식을 고침\./);
  assert.equal(text.match(/Codex 대화/g)!.length, 1);
  // Evidence used only by an earlier task leaves no reference, so the draft is rejected.
  await assert.rejects(
    () => generate([first, { ...second, solutionIds: ['a0'], workDetails: [{ text: '입력 처리를 검토함.', sourceIds: ['a0'] }], remainingDetails: [] }]),
    (error: StatusError) => error.status === 502 && /이미 사용/.test(error.message),
  );
});

test('a first-use source with the wrong date, category or note hint is rejected with its reason', async () => {
  const generate = (tasks: TaskFixture[]) => createDraftGenerator({ apiKey: 'fixture',
    fetchImpl: async () => Response.json(completed(tasks, [])),
  }).generate({ ...payload, notes: { [payload.start]: '이슈: 요청 실패\n해결: 입력 처리 수정\n검증: 확인함', '2026-11-03': '다른 날 메모' } });
  const cases: [TaskFixture, RegExp][] = [
    [{ ...task, issueIds: ['n0', 'n3'], solutionIds: ['c0', 'c1', 'n1'] }, /날짜/],
    [{ ...task, solutionIds: ['c0', 'n1'], verificationIds: ['c1'] }, /\(.*(커밋|메모가 아닌).*\)/],
    [{ ...task, issueIds: ['n1'], solutionIds: ['c0', 'c1', 'n0'] }, /지정된 분류/],
  ];
  for (const [changed, reason] of cases)
    await assert.rejects(() => generate([changed]), (error: StatusError) => error.status === 502 && reason.test(error.message));
});

test('a conversation classified as an issue cannot fall back to its opening request', async () => {
  const title = '이 프로젝트 꼼꼼히 파악해봐';
  const generator = createDraftGenerator({
    apiKey: 'fixture',
    loadConversationSources: () => [
      {
        source: 'codex',
        project: 'example-worker',
        title,
        date: payload.start,
        text: `사용자 10:00\n${title}`,
      },
    ],
    fetchImpl: async () => {
      const output = completed();
      output.output[1].content[0].text = JSON.stringify({
        tasks: [
          { ...task, issueIds: ['a0'], solutionIds: [], verificationIds: [] },
        ],
      });
      return Response.json(output);
    },
  });
  await assert.rejects(
    () =>
      generator.generate({
        ...payload,
        commits: [],
        notes: {},
        conversationPreviewId: 'e'.repeat(32),
      }),
    (error: StatusError) => error.status === 502,
  );
});

test('conversation issues render the grounded problem instead of the opening request', async () => {
  const title = '이 프로젝트 꼼꼼히 파악해봐';
  const quote = '빈 파일을 올리면 오류 안내 없이 처리가 멈춥니다.';
  const source = {
    source: 'codex',
    project: 'example-worker',
    title,
    date: payload.start,
    text: `사용자 10:00\n${title}\n\n사용자 10:01\n${quote}`,
    messageCount: 2,
    truncated: false,
  };
  const issue = {
    sourceId: 'a0',
    text: '빈 파일 업로드 시 오류 안내 없이 작업이 중단됨.',
    evidenceId: 'a0:e0',
  };
  const issueTask = {
    ...task,
    issueIds: ['a0'],
    solutionIds: [],
    verificationIds: [],
    workDetails: [],
  };
  const generate = (tasks: TaskFixture[], issues?: IssueSummary[], transform = (value: Record<string, unknown>): unknown => value) =>
    createDraftGenerator({
      apiKey: 'fixture',
      loadConversationSources: () => [source],
      fetchImpl: async () => {
        const response = completed(tasks, issues);
        response.output[1].content[0].text = JSON.stringify(transform(JSON.parse(response.output[1].content[0].text) as Record<string, unknown>));
        return Response.json(response);
      },
    }).generate({
      ...payload,
      commits: [],
      notes: {},
      conversationPreviewId: 'e'.repeat(32),
    });
  const result = await generate([issueTask], [issue]);
  assert.match(
    result.entries[0].markdown,
    /- 이슈\n  - 빈 파일 업로드 시 오류 안내 없이 작업이 중단됨\.\n- 참고\n  - Codex 대화/,
  );
  assert.doesNotMatch(
    result.entries[0].markdown,
    /이 프로젝트 꼼꼼히 파악해봐/,
  );
  for (const issues of [
    [],
    [{ ...issue, text: title }],
    [{ ...issue, evidenceId: 'a0:e99' }],
    [{ ...issue, evidenceId: 'a1:e0' }],
    [{ ...issue, sourceId: 'invented' }],
    [{ ...issue, sourceId: 'c0' }],
    [issue, issue],
    [{ ...issue, text: '설명\n### injected' }],
    [{ ...issue, text: '가'.repeat(401) }],
    [{ ...issue, evidenceId: '' }],
    [{ ...issue, evidenceId: 0 }],
    [{ sourceId: 'a0', text: issue.text, quote }],
    [{ ...issue, extra: 'unexpected' }],
  ])
    await assert.rejects(
      () => generate([issueTask], issues),
      (error: StatusError) => error.status === 502,
    );
  const requestTask = {
    ...issueTask,
    issueIds: [],
    solutionIds: ['a0'],
    workDetails: [
      { text: '프로젝트 구성과 처리 흐름을 검토함.', sourceIds: ['a0'] },
    ],
  };
  const noIssue = await generate([requestTask], []);
  assert.doesNotMatch(noIssue.entries[0].markdown, /^- 이슈$/m);
  await assert.rejects(
    () => generate([requestTask], [], value => ({ ...value, conversationIssues: [issue] })),
    (error: StatusError) => error.status === 502,
  );
  await assert.rejects(
    () => generate([{ ...issueTask, date: '2026-11-03' }], [issue]),
    (error: StatusError) => error.status === 502,
  );
});

test('conversation evidence uses bounded server-issued references without duplicating or changing preview text', async () => {
  const text = '가'.repeat(999) + '😀 확인할 문제\n다음 줄';
  let sent!: SentSource;
  const result = await createDraftGenerator({
    apiKey: 'fixture',
    loadConversationSources: () => [
      {
        source: 'codex',
        project: 'project',
        title: '검토 요청',
        date: payload.start,
        text,
      },
    ],
    fetchImpl: async (_url, options) => {
      sent = (JSON.parse((JSON.parse(options!.body as string) as ProviderRequest).input[1].content) as SentInput).sources[0];
      return Response.json(
        completed([
          {
            ...task,
            issueIds: [],
            solutionIds: ['a0'],
            verificationIds: [],
            workDetails: [
              { text: '입력 처리 방식을 검토함.', sourceIds: ['a0'] },
            ],
          },
        ]),
      );
    },
  }).generate({
    ...payload,
    commits: [],
    notes: {},
    conversationPreviewId: 'e'.repeat(32),
  });
  assert.deepEqual(
    sent.evidence.map((part) => part.id),
    ['a0:e0', 'a0:e1'],
  );
  assert.equal(sent.evidence.map((part) => part.text).join(''), text);
  assert(sent.evidence.every((part) => Array.from(part.text).length <= 1000));
  assert(sent.evidence[0].text.endsWith('😀'));
  assert.equal(sent.text, undefined);
  assert.match(result.entries[0].markdown, /입력 처리 방식을 검토함/);
});

test('expired or invalid conversation previews fail before any paid request', async () => {
  let calls = 0;
  const generator = createDraftGenerator({
    apiKey: 'fixture',
    loadConversationSources: () => {
      throw Object.assign(new Error('대화 미리보기를 다시 확인해주세요.'), {
        status: 400,
      });
    },
    fetchImpl: async () => {
      calls++;
      return Response.json(completed());
    },
  });
  for (const conversationPreviewId of ['../../escape', 'a'.repeat(32)])
    await assert.rejects(
      () =>
        generator.generate({
          ...payload,
          commits: [],
          notes: {},
          conversationPreviewId,
        }),
      (error: StatusError) => error.status === 400,
    );
  assert.equal(calls, 0);
});

test('Claude Code frozen conversations are accepted and cited with their own provider label', async () => {
  let calls = 0;
  const generator = createDraftGenerator({
    apiKey: 'fixture',
    loadConversationSources: () => [{
      source: 'claude', project: 'example-worker', title: '입력 처리 논의', date: payload.start,
      text: '사용자: 빈 입력 처리를 검토하자.\nAI 응답(미검증): 오류 안내를 제안함.',
    }],
    fetchImpl: async (_url, options) => {
      calls++;
      const sources = (JSON.parse((JSON.parse(options!.body as string) as ProviderRequest).input[1].content) as SentInput).sources;
      assert.equal(sources[0].source, 'claude');
      return Response.json(completed([{
        ...task, issueIds: [], solutionIds: ['a0'], verificationIds: [],
        workDetails: [{ text: '빈 입력의 오류 안내 방식을 논의함.', sourceIds: ['a0'] }],
      }]));
    },
  });
  const result = await generator.generate({ ...payload, commits: [], notes: {}, conversationPreviewId: 'c'.repeat(32) });
  assert.equal(calls, 1);
  assert.match(result.entries[0].markdown, /Claude Code 대화 · example-worker/);
  assert.doesNotMatch(result.entries[0].markdown, /Kiro|^- 검증$/m);
});

test('task validation names the specific rule an AI task broke without leaking prose', async () => {
  const run = (tasks: unknown) => createDraftGenerator({ apiKey: 'fixture',
    fetchImpl: async () => {
      const response = completed();
      response.output[1].content[0].text = JSON.stringify({ tasks });
      return Response.json(response);
    },
  }).generate({ ...payload, commits: [], notes: { [payload.start]: '해결: 입력 처리 수정\n해결: 화면 문구 수정' } });
  const group = (sourceIds: string[], count = 1) => ({ sourceIds, workDetails: Array<string>(count).fill('입력 처리 방식을 변경함.'), remainingDetails: [] });
  const base = { date: payload.start, title: '입력 처리 개선', issues: [], verificationIds: [], remainingDetails: [],
    solutions: [group(['n0']), group(['n1'])] };
  assert.equal((await run([base])).taskCount, 1);
  // A source repeated across solution groups is kept once.
  assert.equal((await run([{ ...base, solutions: [group(['n0']), group(['n0', 'n1'])] }])).taskCount, 1);
  for (const [changed, expected] of [
    [{ solutions: [group(['n0'], 12), group(['n1'])] }, /작업 설명이 한 업무 최대 12개/],
    [{ remainingDetails: Array<Detail>(7).fill({ text: '확인 대기 fixture-private-prose', sourceIds: ['n0'] }) }, /남은 작업이 한 업무 최대 6개/],
    [{ title: '가'.repeat(121) }, /업무 제목이 비어 있거나 120자/],
    [{ title: ' ' }, /업무 제목이 비어 있거나 120자/],
    // Hangul keeps the language check from masking the control-character rule.
    [{ title: '입력\n### 처리' }, /업무 제목이 비어 있거나 120자/],
    [{ solutions: [] }, /업무의 제목·분류 형식을 확인하지 못했어요/],
  ] as [Record<string, unknown>, RegExp][]) await assert.rejects(() => run([{ ...base, ...changed }]), (error: StatusError) => {
    assert.equal(error.status, 502);
    assert.match(error.message, expected);
    assert.match(error.message, /기존 초안은 유지됩니다/);
    assert.doesNotMatch(error.message, /fixture-private-prose/);
    return true;
  });
});

test('issue entries repeating one source are merged without losing or inventing evidence', async () => {
  const run = (issues: unknown) => createDraftGenerator({ apiKey: 'fixture',
    loadConversationSources: () => [{ source: 'claude', project: 'project', date: payload.start,
      title: '입력 오류 검토', text: '사용자: 빈 입력 오류와 저장 지연이 함께 발생함.' }],
    fetchImpl: async () => {
      const response = completed();
      response.output[1].content[0].text = JSON.stringify({ tasks: [{
        date: payload.start, title: '입력 처리 개선', issues, verificationIds: [], remainingDetails: [],
        solutions: [{ sourceIds: ['a0'], workDetails: ['빈 입력 처리 방안을 검토함.'], remainingDetails: [] }],
      }] });
      return Response.json(response);
    },
  }).generate({ ...payload, commits: [], notes: { [payload.start]: '이슈: 입력 처리 문제' }, conversationPreviewId: 'e'.repeat(32) });
  const summary = (text: string) => ({ sourceId: 'a0', summaries: [{ text, evidenceId: 'a0:e0' }] });
  const note = { sourceId: 'n0', summaries: [] };
  const result = await run([summary('빈 입력에서 오류가 발생함.'), note, summary('저장 처리가 지연됨.'), note]);
  assert.match(result.entries[0].markdown,
    /- 이슈\n  - 빈 입력에서 오류가 발생함\.\n  - 저장 처리가 지연됨\.\n  - 입력 처리 문제\n- 해결/);
  assert.equal(result.entries[0].markdown.match(/입력 처리 문제/g)!.length, 1);
  // The note stays assigned so each rejection comes from the summary rule, not from an omitted source.
  for (const issues of [
    [summary('같은 문제.'), summary('같은 문제.'), note],
    [summary('첫째 문제.'), summary('둘째 문제.'), summary('셋째 문제.'), summary('넷째 문제.'), note],
  ]) await assert.rejects(() => run(issues), (error: StatusError) => error.status === 502 && /대화 이슈의 본문 근거·출처/.test(error.message));
});

test('solution groups citing the same sources are merged and partial overlaps keep each source once', async () => {
  const run = (solutions: unknown) => createDraftGenerator({ apiKey: 'fixture',
    fetchImpl: async () => {
      const response = completed();
      response.output[1].content[0].text = JSON.stringify({ tasks: [{
        date: payload.start, title: '입력 처리 개선', issues: [], verificationIds: [], remainingDetails: [], solutions,
      }] });
      return Response.json(response);
    },
  }).generate({ ...payload, commits: [], notes: { [payload.start]: '해결: 입력 처리 수정\n해결: 화면 문구 수정' } });
  const group = (sourceIds: string[], text?: string) => ({ sourceIds, workDetails: [text], remainingDetails: [] });
  const result = await run([group(['n0', 'n1']), group(['n1', 'n0'], '화면 문구를 정리함.')].map((item, index) =>
    index ? item : { ...item, workDetails: ['입력 검사 기준을 변경함.'] }));
  assert.match(result.entries[0].markdown, /- 해결\n  - 입력 검사 기준을 변경함\.\n  - 화면 문구를 정리함\.\n- 참고/);
  const partial = await run([group(['n0'], '입력 검사 기준을 변경함.'), group(['n0', 'n1'], '화면 문구를 정리함.')]);
  assert.equal(partial.entries[0].markdown.match(/입력 검사 기준을 변경함\./g)!.length, 1);
  for (const [solutions, expected] of [
    [[group(['n0', 'n1'], '같은 작업.'), group(['n0', 'n1'], '같은 작업.')], /기존 초안은 유지됩니다/],
  ] as [unknown, RegExp][]) await assert.rejects(() => run(solutions), (error: StatusError) => error.status === 502 && expected.test(error.message));
});

test('prompt keeps independent changes of one source inside a single solution group', async () => {
  let system!: string;
  await createDraftGenerator({ apiKey: 'fixture',
    fetchImpl: async (_url, options) => {
      system = (JSON.parse(options!.body as string) as ProviderRequest).input[0].content;
      return Response.json(completed());
    },
  }).generate(payload);
  // Splitting one commit's changes into sibling groups is what produced partial-overlap rejections.
  assert.match(system, /여러 solutions 항목에도 중복 배정하지 마세요/);
  assert.match(system, /독립적인 변경점[^.\n]*같은 solutions 항목의 workDetails/);
});

test('accepts exactly 350 sources and rejects 351 before any OpenAI request', async () => {
  const days = Array.from({ length: 7 }, (_, index) => `2026-11-0${index + 2}`);
  const notesFor = (extra = 0) => Object.fromEntries(days.map((date, index) => [
    date, Array.from({ length: 50 + (index === 0 ? extra : 0) }, (_, line) => `해결: 입력 처리 ${line}`).join('\n'),
  ]));
  const run = async (notes: Record<string, string>) => {
    let calls = 0;
    const result = await createDraftGenerator({ apiKey: 'fixture',
      fetchImpl: async () => { calls++; return Response.json({ status: 'incomplete', output: [] }); },
    }).generate({ ...payload, end: '2026-11-08', commits: [], notes }).then(() => null, (error: StatusError) => error);
    return { calls, error: result };
  };
  const accepted = await run(notesFor());
  assert.equal(accepted.calls, 1);
  assert.equal(accepted.error!.status, 502);
  const rejected = await run(notesFor(1));
  assert.equal(rejected.calls, 0);
  assert.equal(rejected.error!.status, 400);
  assert.match(rejected.error!.message, /최대 350개/);
});

test('OpenAI 400 details expose only code and param and detect oversized input', async () => {
  const run = (body: string) => createDraftGenerator({ apiKey: 'fixture-secret',
    fetchImpl: async () => new Response(body, { status: 400 }),
  }).generate(payload).then(() => assert.fail('expected rejection'), (error: StatusError) => error);
  const secret = 'sk-fixture0000000000000000';
  const echoed = `${secret} 비공개 fixture 문장`;
  let error = await run(JSON.stringify({ error: { message: `Input exceeds the context window of this model. ${echoed}`, code: null, param: null } }));
  assert.equal(error.status, 502);
  assert.match(error.message, /처리할 수 있는 길이를 넘었어요/);
  assert.match(error.message, /기존 초안은 유지됩니다/);
  assert.doesNotMatch(error.message, /sk-fixture|비공개/);
  error = await run(JSON.stringify({ error: { message: 'x', code: 'context_length_exceeded' } }));
  assert.match(error.message, /처리할 수 있는 길이를 넘었어요/);
  error = await run(JSON.stringify({ error: { message: `Invalid value ${echoed}`, code: 'invalid_value', param: 'text.format' } }));
  assert.equal(error.status, 502);
  assert.match(error.message, /구조화 출력 설정을 확인해주세요\. \(OpenAI: code=invalid_value, param=text\.format\)/);
  assert.doesNotMatch(error.message, /sk-fixture|비공개|Invalid value/);
  error = await run(JSON.stringify({ error: { message: 'x', code: `bad code ${echoed}`, param: 'a'.repeat(65) } }));
  assert.doesNotMatch(error.message, /OpenAI:|sk-fixture|비공개/);
  for (const body of ['not json ' + echoed, '', '{"error":"text"}', 'null']) {
    error = await run(body);
    assert.equal(error.status, 502);
    assert.match(error.message, /구조화 출력 설정을 확인해주세요\./);
    assert.doesNotMatch(error.message, /OpenAI:|sk-fixture|비공개/);
  }
});

test('OPENAI_CONTEXT_WINDOW counts exact input tokens first and blocks over-limit requests before generation', async () => {
  const limit = 1050000;
  // `contextWindow: null` checks the unset case the server also tolerates.
  const run = (tokens: number, contextWindow: number | null = limit, countResponse?: Response) => {
    const calls: { url: string; options: RequestInit | undefined; body: ProviderRequest }[] = [];
    const generator = createDraftGenerator({ apiKey: 'fixture-secret', contextWindow: contextWindow as number,
      fetchImpl: async (url, options) => {
        calls.push({ url: url as string, options, body: (JSON.parse(options!.body as string) as ProviderRequest) });
        if ((url as string).endsWith('/v1/responses/input_tokens'))
          return countResponse ?? Response.json({ object: 'response.input_tokens', input_tokens: tokens });
        return Response.json(completed());
      },
    });
    return { calls, result: generator.generate(payload) };
  };
  // Under the limit: one count call, then the generation call with the same model, input and schema.
  let { calls, result } = run(limit - 40000 - 1);
  assert.equal((await result).taskCount, 1);
  assert.deepEqual(calls.map(call => call.url), ['https://api.openai.com/v1/responses/input_tokens', 'https://api.openai.com/v1/responses']);
  const [count, generation] = calls;
  assert.deepEqual(count.body, { model: generation.body.model, input: generation.body.input, text: generation.body.text });
  assert(!('store' in count.body) && !('max_output_tokens' in count.body));
  assert.equal(count.options!.redirect, 'error');
  assert.equal((count.options!.headers as Record<string, string>).Authorization, 'Bearer fixture-secret');
  // Exactly at the limit is allowed.
  ({ calls, result } = run(limit - 40000));
  assert.equal((await result).taskCount, 1);
  assert.equal(calls.length, 2);
  // One token over: no generation call and the Korean error states both numbers.
  ({ calls, result } = run(limit - 40000 + 1));
  await assert.rejects(() => result, (error: StatusError) => error.status === 400 &&
    /1,010,001토큰/.test(error.message) && /1,050,000토큰/.test(error.message) &&
    /기존 초안은 유지됩니다/.test(error.message));
  assert.deepEqual(calls.map(call => call.url), ['https://api.openai.com/v1/responses/input_tokens']);
  // Failing or malformed count responses stop before generation without leaking the body.
  for (const response of [
    new Response('fixture-secret private-upstream-body', { status: 500 }),
    new Response(JSON.stringify({ error: { message: 'private fixture sentence', code: 'invalid_value', param: 'input' } }), { status: 400 }),
    Response.json({ object: 'response.input_tokens', input_tokens: 'many' }),
    Response.json({ object: 'other', input_tokens: 1 }),
    new Response('not json', { status: 200 }),
  ]) {
    ({ calls, result } = run(0, limit, response));
    await assert.rejects(() => result, (error: StatusError) => error.status === 502 &&
      /기존 초안은 유지됩니다|확인해주세요/.test(error.message) &&
      !/fixture-secret|private/.test(error.message));
    assert.equal(calls.length, 1);
  }
  ({ calls, result } = run(0, limit, new Response(JSON.stringify({ error: { message: 'x', code: 'invalid_value', param: 'input' } }), { status: 400 })));
  await assert.rejects(() => result, (error: StatusError) => /code=invalid_value, param=input/.test(error.message));
  // A network failure of the count request is not retried.
  let attempts = 0;
  await assert.rejects(() => createDraftGenerator({ apiKey: 'fixture', contextWindow: limit,
    fetchImpl: async () => { attempts++; throw new Error('fixture-secret upstream'); },
  }).generate(payload), (error: StatusError) => error.status === 502 && !/fixture-secret/.test(error.message));
  assert.equal(attempts, 1);
  // Unset window: no count call and one generation call, as before.
  ({ calls, result } = run(0, null));
  assert.equal((await result).taskCount, 1);
  assert.deepEqual(calls.map(call => call.url), ['https://api.openai.com/v1/responses']);
});

test('summaries share the context-window check and OPENAI_CONTEXT_WINDOW is validated', async () => {
  const urls: string[] = [];
  const generator = createDraftGenerator({ apiKey: 'fixture', contextWindow: 100000,
    fetchImpl: async url => {
      urls.push(url as string);
      return (url as string).endsWith('/input_tokens') ? Response.json({ object: 'response.input_tokens', input_tokens: 60001 }) : Response.json({});
    },
  });
  await assert.rejects(() => generator.summarize({ start: payload.start, end: payload.end,
    entries: [{ date: payload.start, markdown: '- 입력 처리 수정' }] }), (error: StatusError) => error.status === 400 && /60,001토큰/.test(error.message));
  assert.deepEqual(urls, ['https://api.openai.com/v1/responses/input_tokens']);
  assert.equal(parseContextWindow(undefined), undefined);
  assert.equal(parseContextWindow(''), undefined);
  assert.equal(parseContextWindow('1050000'), 1050000);
  for (const value of ['0', '-5', '1.5', '1e6', 'abc', '1,050,000', '40000', '12345678901234'])
    assert.throws(() => parseContextWindow(value), /OPENAI_CONTEXT_WINDOW/, value);
});
