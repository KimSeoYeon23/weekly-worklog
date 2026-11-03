import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftGenerator } from '../lib/ai-draft.mjs';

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
const task = {
  date: '2026-11-02',
  title: '요청 처리 개선',
  issueIds: ['n0'],
  solutionIds: ['c0', 'c1', 'n1'],
  verificationIds: ['n2'],
  workDetails: [],
};
const completed = (tasks = [task], conversationIssues = []) => ({
  status: 'completed',
  output: [
    { type: 'reasoning' },
    {
      type: 'message',
      content: [
        {
          type: 'output_text',
          text: JSON.stringify({ tasks, conversationIssues }),
        },
      ],
    },
  ],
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
  let sources;
  let contextRead = false;
  const result = await createDraftGenerator({
    apiKey: 'fixture',
    loadCommitContexts: async (commits) => {
      assert.deepEqual(commits, original.commits);
      contextRead = true;
      return new Map([[`${commits[0].repository}\0${commits[0].hash}`, '입력 처리 변경\nAuthorization: fixture-context-private']]);
    },
    fetchImpl: async (_url, options) => {
      assert(contextRead);
      sources = JSON.parse(JSON.parse(options.body).input[1].content).sources;
      const notes = sources.filter(source => source.type === 'note');
      return Response.json(completed([{
        date: input.start, title: '입력 처리 보완',
        issueIds: notes.filter(source => source.hint === 'issueIds').map(source => source.id),
        solutionIds: sources.filter(source => source.type === 'commit' || source.hint === 'solutionIds').map(source => source.id),
        verificationIds: notes.filter(source => source.hint === 'verificationIds').map(source => source.id),
        workDetails: [{ text: '입력 오류 처리를 보완함', sourceIds: ['c0'] }],
      }]));
    },
  }).generate(input);
  assert.deepEqual(input, original);
  assert.doesNotMatch(JSON.stringify(sources), /fixture-(?:subject|note|remaining|context)-private|opaque-fixture-block|fixture@example\.invalid|sk-proj-A/);
  assert.equal(sources[0].text, '[민감 정보 가능성이 있는 줄 제외]');
  assert.equal(sources[0].repository, 'project/[이메일 제외]');
  assert.match(sources[0].context, /입력 처리 변경/);
  const notes = sources.filter(source => source.type === 'note');
  assert.deepEqual(notes.map(source => source.line), [1, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.equal(notes.find(source => source.line === 8).hint, 'verificationIds');
  assert.equal(notes.find(source => source.line === 9).remaining, true);
  for (const line of [4, 5, 6]) assert.equal(notes.find(source => source.line === line).text, '[민감 정보 블록 제외]');
  assert.doesNotMatch(JSON.stringify(result), /fixture-(?:subject|note|remaining|context)-private|opaque-fixture-block|fixture@example\.invalid|sk-proj-A/);
  assert.match(result.entries[0].markdown, /테스트 2개 통과/);
  assert.match(result.entries[0].markdown, /메모 2026\.11\.02 7행/);
  assert.match(result.entries[0].markdown, /project\/\[이메일 제외\]/);
});

test('groups related repositories into a work unit with original source evidence only', async () => {
  let requestBody;
  const generator = createDraftGenerator({
    apiKey: 'fixture-secret',
    fetchImpl: async (url, options) => {
      assert.equal(url, 'https://api.openai.com/v1/responses');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, 'Bearer fixture-secret');
      requestBody = JSON.parse(options.body);
      return Response.json(completed());
    },
  });
  const result = await generator.generate(payload);
  assert.equal(requestBody.store, false);
  assert.equal(requestBody.text.format.strict, true);
  assert.equal(requestBody.text.format.type, 'json_schema');
  assert.equal(requestBody.max_output_tokens, 12000);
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

test('the provider contract bounds titles and work descriptions before server validation', async () => {
  const result = await createDraftGenerator({
    apiKey: 'fixture',
    fetchImpl: async (_url, options) => {
      const items = JSON.parse(options.body).text.format.schema.properties.tasks.items;
      const properties = (items.anyOf?.[0] ?? items).properties;
      for (const field of [properties.title, properties.workDetails.items.properties.text]) {
        assert.equal(field.minLength, 1);
        assert.equal(field.maxLength, 120);
        const pattern = new RegExp(field.pattern);
        assert(pattern.test('요청 처리 보완'));
        for (const invalid of ['', '  ', '제목\n다음 줄', '제목\u007f'])
          assert(!pattern.test(invalid));
      }
      assert.equal(properties.workDetails.items.properties.sourceIds.minItems, 1);
      return Response.json(completed([
        {
          ...task,
          title: '제'.repeat(Math.min(properties.title.maxLength ?? 121, 121)),
          workDetails: Array.from(
            { length: Math.min(properties.workDetails.maxItems ?? 7, 7) },
            () => ({ text: '요청 처리 보완', sourceIds: ['c0'] }),
          ),
        },
      ]));
    },
  }).generate(payload);
  assert.equal(result.taskCount, 1);
  assert.equal(result.entries[0].markdown.match(/  - 요청 처리 보완/g).length, 6);
});

test('every provider task variant requires evidence and preserves issue-only and verification-only work', async () => {
  for (const [section, label] of [
    ['issueIds', '이슈'], ['solutionIds', '해결'], ['verificationIds', '검증'],
  ]) {
    const result = await createDraftGenerator({
      apiKey: 'fixture',
      fetchImpl: async (_url, options) => {
        const items = JSON.parse(options.body).text.format.schema.properties.tasks.items;
        const variants = items.anyOf ?? [items];
        const requiresEvidence = variants.every((variant) =>
          ['issueIds', 'solutionIds', 'verificationIds'].some(
            (key) => (variant.properties[key].minItems ?? 0) >= 1,
          ),
        );
        assert(variants.some((variant) => variant.properties[section].minItems === 1));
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
  let sources;
  const result = await createDraftGenerator({
    apiKey: 'fixture',
    fetchImpl: async (_url, options) => {
      sources = JSON.parse(JSON.parse(options.body).input[1].content).sources;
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
  let sent;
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
  const generate = (tasks) =>
    createDraftGenerator({
      apiKey: 'fixture',
      fetchImpl: async (_url, options) => {
        sent = JSON.parse(JSON.parse(options.body).input[1].content).sources;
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
    (error) => error.status === 502,
  );
});

test('rejects invented, omitted, repeated, cross-date sources and commits as verification', async () => {
  const variants = [
    [{ ...task, verificationIds: ['invented'] }],
    [{ ...task, solutionIds: ['c0', 'n1'] }],
    [{ ...task, solutionIds: ['c0', 'c1', 'n1', 'n1'] }],
    [{ ...task, date: '2026-11-03' }],
    [{ ...task, solutionIds: ['c1', 'n1'], verificationIds: ['c0', 'n2'] }],
    [{ ...task, issueIds: ['n2'], verificationIds: ['n0'] }],
    [{ ...task, title: 'title\n### injected' }],
    [{ ...task, explanation: 'untrusted extra content' }],
  ];
  for (const tasks of variants) {
    const generator = createDraftGenerator({
      apiKey: 'fixture',
      fetchImpl: async () => Response.json(completed(tasks)),
    });
    await assert.rejects(
      () => generator.generate(payload),
      (error) => error.status === 502,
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
      (error) => error.status === 400,
    );
  assert.equal(calls, 0);
});

test('missing key and provider failures are explicit and never expose credentials or raw errors', async () => {
  await assert.rejects(
    () => createDraftGenerator().generate(payload),
    (error) => error.status === 503 && /OPENAI_API_KEY/.test(error.message),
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
      (error) => !/fixture-secret|private-upstream-body/.test(error.message),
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
    (error) => error.status === 502 && !/fixture-secret/.test(error.message),
  );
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
      (error) => error.status === 502 && !/private refusal/.test(error.message),
    );
  }
});

test('serializes paid generation requests and releases the lock after failure', async () => {
  let finish;
  let fail = false;
  const pending = new Promise((resolve) => {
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
    (error) => error.status === 409,
  );
  finish();
  await first;
  fail = true;
  await assert.rejects(
    () => generator.generate(payload),
    (error) => error.status === 502,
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
      assert.equal(commits.length, 1);
      assert.equal(start, payload.start);
      assert.equal(end, payload.end);
      read = true;
      return new Map([
        [
          `${commits[0].repository}\0${commits[0].hash}`,
          'authoritative sanitized context',
        ],
      ]);
    },
    fetchImpl: async (_url, options) => {
      assert(read);
      const sources = JSON.parse(
        JSON.parse(options.body).input[1].content,
      ).sources;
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
    [{ text: 'x'.repeat(121), sourceIds: ['c0'] }],
    [{ text: 'no evidence', sourceIds: [] }],
  ])
    await assert.rejects(
      () =>
        createDraftGenerator({
          apiKey: 'fixture',
          fetchImpl: async () =>
            Response.json(completed([{ ...task, workDetails }])),
        }).generate(payload),
      (error) => error.status === 502,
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
    (error) => error.status === 400,
  );
  assert.equal(calls, 0);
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
  const generate = (responseTask) =>
    createDraftGenerator({
      apiKey: 'fixture',
      loadConversationSources: (id, range) => {
        assert.equal(id, previewId);
        assert.equal(range.start, payload.start);
        return structuredClone(sources);
      },
      fetchImpl: async (_url, options) => {
        const sent = JSON.parse(
          JSON.parse(options.body).input[1].content,
        ).sources;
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
    (error) => error.status === 502,
  );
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
    (error) => error.status === 502,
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
  const generate = (tasks, issues) =>
    createDraftGenerator({
      apiKey: 'fixture',
      loadConversationSources: () => [source],
      fetchImpl: async () => Response.json(completed(tasks, issues)),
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
    [{ ...issue, text: '가'.repeat(121) }],
    [{ ...issue, evidenceId: '' }],
    [{ ...issue, evidenceId: 0 }],
    [{ sourceId: 'a0', text: issue.text, quote }],
    [{ ...issue, extra: 'unexpected' }],
  ])
    await assert.rejects(
      () => generate([issueTask], issues),
      (error) => error.status === 502,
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
    () => generate([requestTask], [issue]),
    (error) => error.status === 502,
  );
  await assert.rejects(
    () => generate([{ ...issueTask, date: '2026-11-03' }], [issue]),
    (error) => error.status === 502,
  );
});

test('conversation evidence uses bounded server-issued references without duplicating or changing preview text', async () => {
  const text = '가'.repeat(999) + '😀 확인할 문제\n다음 줄';
  let sent;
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
      sent = JSON.parse(JSON.parse(options.body).input[1].content).sources[0];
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
      (error) => error.status === 400,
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
      const sources = JSON.parse(JSON.parse(options.body).input[1].content).sources;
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
