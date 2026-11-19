import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request as httpRequest } from 'node:http';
import { createApp } from '../src/main.ts';
import type { AddressInfo } from 'node:net';
import type { ProviderRequest, SentInput, SentSource } from './provider-types.ts';
import type {
  Bootstrap,
  Collection,
  ConversationIndex,
  ConversationPreview,
  Entry,
  GeneratedDraft,
  GeneratedSummary,
  PublicationPreview,
} from '@weekly-worklog/shared/types';

test('publication HTTP flow requires a frozen comparison and writes only its selected task once', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-publication-http-'));
  const parentId = '1'.repeat(32);
  const pageId = '2'.repeat(32);
  const heading = { id: '3'.repeat(32), type: 'heading_2', heading_2: { rich_text: [{ plain_text: '2026.11.02' }] } };
  let writes = 0;
  let written: { children: unknown[] } | undefined;
  const server = createApp({ root, token: 'fixture-notion-secret', parentId, notionFetch: async (url, options) => {
    const path = new URL(url as string).pathname;
    if (path === '/v1/search') return Response.json({ results: [{ id: pageId, parent: { type: 'page_id', page_id: parentId },
      properties: { title: { type: 'title', title: [{ plain_text: '2026.11.02 ~ 2026.11.06' }] } } }], has_more: false });
    if (options!.method === 'PATCH') {
      writes++;
      written = JSON.parse(options!.body as string) as { children: unknown[] };
      return Response.json({ results: written.children });
    }
    return Response.json({ results: [heading], has_more: false });
  } });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(root, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const bootstrap = await fetch(origin + '/api/bootstrap');
  const cookie = bootstrap.headers.get('set-cookie')!.split(';')[0];
  const post = (path: string, value: unknown, headers: Record<string, string> = {}) => fetch(origin + path, { method: 'POST',
    headers: { cookie, origin, 'content-type': 'application/json', ...headers }, body: JSON.stringify(value) });
  const input = { start: '2026-11-02', end: '2026-11-06', entries: [{ date: '2026-11-02', markdown: '### 작업 A\n- 원래 내용\n### 작업 B\n- 추가할 내용' }] };
  assert.equal((await post('/api/publish', input)).status, 409);
  assert.equal((await post('/api/publish/preview', input, { cookie: '' })).status, 401);
  assert.equal((await post('/api/publish/preview', input, { origin: 'https://evil.invalid' })).status, 403);
  const previewResponse = await post('/api/publish/preview', input);
  assert.equal(previewResponse.status, 200);
  const preview = (await previewResponse.json()) as PublicationPreview;
  assert.equal(writes, 0);
  assert.equal(preview.items.length, 2);
  const selection = { start: input.start, end: input.end, previewId: preview.previewId, selectedIds: [preview.items[1].id], entries: [{ date: input.start, markdown: 'forged text' }] };
  assert.equal((await post('/api/publish', selection, { cookie: '' })).status, 401);
  assert.equal((await post('/api/publish', selection, { origin: 'https://evil.invalid' })).status, 403);
  assert.equal((await post('/api/publish', selection)).status, 200);
  assert.equal((await post('/api/publish', selection)).status, 200);
  assert.equal(writes, 1);
  assert.match(JSON.stringify(written), /추가할 내용/);
  assert.doesNotMatch(JSON.stringify(written), /원래 내용|forged text|fixture-notion-secret/);
});

test('HTTP boundaries deny external origins, missing sessions, traversal and invalid bodies', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-http-'));
  const server = createApp({ root });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const request = (path: string, options?: RequestInit) => fetch(`${origin}${path}`, options);
  const boot = await request('/api/bootstrap');
  assert.equal(boot.status, 200);
  assert.equal(boot.headers.get('access-control-allow-origin'), null);
  const cookie = boot.headers.get('set-cookie')!.split(';')[0];
  const config = (await boot.json()) as Bootstrap;
  assert.equal(config.notionConfigured, false);
  assert.equal(config.aiConfigured, false);
  assert.deepEqual(config.repositoryWarnings, []);
  assert.doesNotMatch(JSON.stringify(config), /NOTION_TOKEN|Bearer|session/);
  assert.equal(
    (await request('/api/notion?start=2026-11-02&end=2026-11-06')).status,
    401,
  );
  const notionEntriesPath = '/api/notion/entries?start=2026-11-02&end=2026-11-06';
  assert.equal((await request(notionEntriesPath)).status, 401);
  assert.equal((await request(notionEntriesPath, { headers: { cookie, origin: 'https://evil.invalid' } })).status, 403);
  assert.equal((await request('/api/notion/entries?start=invalid&end=2026-11-06', { headers: { cookie } })).status, 400);
  assert.equal((await request(notionEntriesPath, { headers: { cookie } })).status, 503);
  assert.equal(
    (
      await request('/api/bootstrap', {
        headers: { origin: 'https://evil.invalid' },
      })
    ).status,
    403,
  );
  const spoofedHostStatus = await new Promise((resolve, reject) => {
    httpRequest(
      `${origin}/api/bootstrap`,
      { headers: { host: 'evil.invalid' } },
      (response) => {
        response.resume();
        resolve(response.statusCode);
      },
    )
      .on('error', reject)
      .end();
  });
  assert.equal(spoofedHostStatus, 403);
  assert.equal(
    (
      await request('/api/bootstrap', {
        headers: { 'sec-fetch-site': 'cross-site' },
      })
    ).status,
    403,
  );
  const post = (body: string, headers: Record<string, string> = {}) =>
    request('/api/collect', {
      method: 'POST',
      headers: {
        cookie,
        origin,
        'content-type': 'application/json',
        ...headers,
      },
      body,
    });
  assert.equal(
    (await post('{}', { origin: 'https://evil.invalid' })).status,
    403,
  );
  assert.equal((await post('{}', { origin: '' })).status, 403);
  assert.equal(
    (await post('{}', { 'content-type': 'text/plain' })).status,
    415,
  );
  assert.equal((await post('{')).status, 400);
  assert.equal(
    (
      await post(
        JSON.stringify({
          repositories: ['../escape'],
          start: '2026-11-02',
          end: '2026-11-06',
        }),
      )
    ).status,
    400,
  );
  const largeWeek = {
    start: '2026-11-02',
    end: '2026-11-06',
    entries: Array.from({ length: 5 }, (_, i) => ({
      date: `2026-11-0${i + 2}`,
      markdown: '한'.repeat(12000),
    })),
  };
  const publish = (body: unknown) =>
    request('/api/publish', {
      method: 'POST',
      headers: { cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  assert.equal(
    (await publish(largeWeek)).status,
    409,
    'publication without a frozen comparison is rejected',
  );
  const previewRequest = (body: unknown, headers: Record<string, string> = {}) => request('/api/publish/preview', {
    method: 'POST', headers: { cookie, origin, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  assert.equal((await previewRequest(largeWeek)).status, 503, 'valid preview reaches Notion credential validation');
  assert.equal((await previewRequest(largeWeek, { cookie: '' })).status, 401);
  assert.equal((await previewRequest(largeWeek, { origin: 'https://evil.invalid' })).status, 403);
  assert.equal((await publish({ text: 'x'.repeat(2200000) })).status, 413);
  const malformedCookieStatus = await new Promise((resolve, reject) => {
    httpRequest(
      `${origin}/api/notion`,
      { headers: { cookie: `worklog_session=${'é'.repeat(64)}` } },
      (response) => {
        response.resume();
        resolve(response.statusCode);
      },
    )
      .on('error', reject)
      .end();
  });
  assert.equal(malformedCookieStatus, 401);
  assert.equal((await request('/.env')).status, 404);
  assert.equal((await request('/lib/notion.mjs')).status, 404);
  assert.equal((await request('/server/notion.ts')).status, 404);
  const home = await request('/');
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /id="root"/);
  assert.match(html, /src="\/app.js"/);
  assert.match(html, /href="\/app.css"/);
  assert.equal((await request('/app.js')).status, 200);
  assert.equal((await request('/app.css')).status, 200);
  assert.equal((await request('/app.mjs')).status, 404);
  assert.equal((await request('/core.mjs')).status, 404);
  assert.equal((await request('/src/main.tsx')).status, 404);
  assert.doesNotMatch(
    home.headers.get('content-security-policy')!,
    /unsafe-inline|unsafe-eval/,
  );
  assert.match(
    home.headers.get('content-security-policy')!,
    /frame-ancestors 'none'/,
  );
});

test('Notion entry import reads the authorized week without Notion writes or paid AI calls', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-notion-read-http-'));
  let reads = 0;
  let aiCalls = 0;
  const server = createApp({
    root,
    token: 'fixture-notion-read-secret',
    parentId: '1'.repeat(32),
    notionFetch: async (url, options) => {
      reads++;
      if (String(url).endsWith('/search')) {
        assert.equal(options!.method, 'POST');
        return Response.json({ results: [{ id: '2'.repeat(32), parent: { type: 'page_id', page_id: '1'.repeat(32) }, properties: { title: { type: 'title', title: [{ plain_text: '2026.11.02 ~ 2026.11.06' }] } } }], has_more: false });
      }
      assert.equal(options!.method, 'GET');
      return Response.json({ results: Array.from({ length: 5 }, (_, index) => [
        { type: 'heading_2', heading_2: { rich_text: [{ plain_text: `2026.11.0${index + 2}` }] } },
        { type: 'paragraph', paragraph: { rich_text: [{ plain_text: '처리 보완, 외부 배포 미수행' }] } },
      ]).flat(), has_more: false });
    },
    openaiApiKey: 'fixture-not-used',
    openaiFetch: async () => { aiCalls++; throw Error('must not call'); },
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const bootstrap = await fetch(origin + '/api/bootstrap');
  const cookie = bootstrap.headers.get('set-cookie')!.split(';')[0];
  const path = '/api/notion/entries?start=2026-11-02&end=2026-11-06';
  assert.equal((await fetch(origin + path)).status, 401);
  assert.equal(reads, 0);
  const response = await fetch(origin + path, { headers: { cookie } });
  assert.equal(response.status, 200);
  const result = (await response.json()) as { entries: Entry[] };
  assert.equal(result.entries.length, 5);
  assert.match(result.entries[0].markdown, /외부 배포 미수행/);
  assert.doesNotMatch(JSON.stringify(result), /fixture-notion-read-secret|fixture-not-used/);
  assert.equal(aiCalls, 0);
});

test('Notion bootstrap requires both a token and an explicit valid parent page', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-notion-config-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [token, parentId, expected] of [
    ['fixture-token', undefined, false],
    ['fixture-token', 'invalid', false],
    ['', '1'.repeat(32), false],
    ['fixture-token', '11111111-1111-1111-1111-111111111111', true],
  ] as [string, string | undefined, boolean][]) {
    let externalCalls = 0;
    const server = createApp({ root, token, parentId, notionFetch: async () => {
      externalCalls++;
      throw Error('must not call');
    } });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const response = await fetch(origin + '/api/bootstrap');
      const cookie = response.headers.get('set-cookie')!.split(';')[0];
      assert.equal(((await response.json()) as Bootstrap).notionConfigured, expected);
      if (!expected) {
        const result = await fetch(origin + '/api/notion?start=2026-11-02&end=2026-11-06', { headers: { cookie } });
        assert.equal(result.status, 503);
        assert.equal(externalCalls, 0);
      }
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  }
});

test('AI generation requires session and exact origin before any paid external request', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-ai-http-'));
  const repo = join(root, 'api');
  await mkdir(repo);
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: repo,
      stdio: 'pipe',
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: '2026-11-02T10:00:00+09:00',
        GIT_COMMITTER_DATE: '2026-11-02T10:00:00+09:00',
      },
    })
      .toString()
      .trim();
  git('init', '-q');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  await writeFile(join(repo, 'parser.ts'), 'export const retryLimit = 3;');
  git('add', '.');
  git('commit', '-qm', 'Fix parser');
  const hash = git('rev-parse', 'HEAD');
  let calls = 0;
  const server = createApp({
    root,
    openaiApiKey: 'http-fixture-secret',
    openaiFetch: async (_url, options) => {
      calls++;
      const request = (JSON.parse(options!.body as string) as ProviderRequest);
      assert.equal(request.store, false);
      assert.doesNotMatch(JSON.stringify(request.input), /http-fixture-secret/);
      assert.match(
        (JSON.parse(request.input[1].content) as SentInput).sources[0].context!,
        /retryLimit = 3/,
      );
      return Response.json({
        status: 'completed',
        output: [
          {
            type: 'message',
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({
                  tasks: [
                    {
                      date: '2026-11-02',
                      title: '파서 수정',
                      issues: [],
                      verificationIds: [],
                      remainingDetails: [],
                      solutions: [
                        {
                          sourceIds: ['c0'],
                          workDetails: ['입력 처리 재시도 횟수 제한 추가'],
                          remainingDetails: [],
                        },
                      ],
                    },
                  ],
                }),
              },
            ],
          },
        ],
      });
    },
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const bootstrap = await fetch(origin + '/api/bootstrap');
  const cookie = bootstrap.headers.get('set-cookie')!.split(';')[0];
  const config = (await bootstrap.json()) as Bootstrap;
  assert.equal(config.aiConfigured, true);
  assert.doesNotMatch(
    JSON.stringify(config),
    /http-fixture-secret|OPENAI_API_KEY/,
  );
  const payload = {
    start: '2026-11-02',
    end: '2026-11-06',
    commits: [
      {
        date: '2026-11-02',
        repository: 'api',
        subject: 'Fix parser',
        hash,
      },
    ],
    notes: {},
  };
  const send = (headers?: Record<string, string>, body: unknown = payload) =>
    fetch(origin + '/api/generate', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  assert.equal((await send({})).status, 401);
  assert.equal(
    (await send({ cookie, origin: 'https://evil.invalid' })).status,
    403,
  );
  assert.equal(
    (await send({ cookie, 'content-type': 'text/plain' })).status,
    415,
  );
  assert.equal(
    (await send({ cookie }, { ...payload, commits: [], notes: {} })).status,
    400,
  );
  assert.equal(calls, 0);
  assert.equal(
    (
      await send(
        { cookie },
        {
          ...payload,
          commits: [{ ...payload.commits[0], hash: 'f'.repeat(40) }],
        },
      )
    ).status,
    400,
  );
  assert.equal(calls, 0);
  const response = await send({ cookie });
  assert.equal(response.status, 200);
  const result = (await response.json()) as GeneratedDraft;
  assert.equal(result.taskCount, 1);
  assert.doesNotMatch(result.entries[0].markdown, /^- 검증$/m);
  assert.doesNotMatch(JSON.stringify(result), /http-fixture-secret/);
  assert.equal(calls, 1);
});

test('weekly summaries enforce HTTP boundaries and return only validated summaries', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-summary-http-'));
  let calls = 0;
  const server = createApp({
    root,
    openaiApiKey: 'summary-fixture-secret',
    openaiFetch: async (_url, options) => {
      calls++;
      const body = (JSON.parse(options!.body as string) as ProviderRequest);
      assert.equal(body.text.format.name, 'weekly_summary');
      assert.doesNotMatch(JSON.stringify(body.input), /summary-fixture-secret/);
      return Response.json({
        status: 'completed',
        output: [
          {
            type: 'message',
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({
                  work: [{ text: '요청 처리 수정', sourceIds: ['d0'] }],
                  results: [],
                  remaining: [],
                }),
              },
            ],
          },
        ],
      });
    },
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const bootstrap = await fetch(origin + '/api/bootstrap');
  const cookie = bootstrap.headers.get('set-cookie')!.split(';')[0];
  const payload = {
    start: '2026-11-02',
    end: '2026-11-06',
    entries: [{ date: '2026-11-02', markdown: '- 요청 처리 수정' }],
  };
  const send = (headers = {}, body = payload) =>
    fetch(origin + '/api/summarize', {
      method: 'POST',
      headers: {
        cookie,
        origin,
        'content-type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
    });
  assert.equal((await send({ cookie: '' })).status, 401);
  assert.equal((await send({ origin: 'https://evil.invalid' })).status, 403);
  assert.equal((await send({ 'content-type': 'text/plain' })).status, 415);
  assert.equal((await send({}, { ...payload, entries: [] })).status, 400);
  assert.equal(calls, 0);
  const response = await send();
  const result = (await response.json()) as GeneratedSummary;
  assert.equal(response.status, 200);
  assert.match(result.markdown, /요청 처리 수정 \(11\.02\)/);
  assert.doesNotMatch(JSON.stringify(result), /summary-fixture-secret/);
  assert.equal(calls, 1);
});

test('local conversation preview is protected, costs no model call and freezes reviewed input', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-conversation-http-'));
  const codexRoot = join(root, 'source-codex');
  const kiroRoot = join(root, 'source-kiro');
  const claudeRoot = join(root, 'source-claude');
  await Promise.all([mkdir(codexRoot), mkdir(kiroRoot), mkdir(claudeRoot)]);
  const file = join(codexRoot, 'conversation.jsonl');
  const raw = [
    { type: 'session_meta', payload: { cwd: root } },
    {
      timestamp: '2026-11-02T02:00:00Z',
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'user',
        content: [
          {
            type: 'input_text',
            text: '이 프로젝트 꼼꼼히 파악해봐.\n빈 입력을 받으면 작업이 멈춥니다. 입력 검사 방안을 논의했고, 외부 동작 확인은 남았습니다.',
          },
        ],
      },
    },
  ];
  await writeFile(
    file,
    raw.map((item) => JSON.stringify(item)).join('\n') + '\n',
  );
  let calls = 0;
  const server = createApp({
    root,
    conversationOptions: {
      codexRoot,
      kiroRoot,
      claudeRoot,
      listKiroSessions: async () => [],
    },
    openaiApiKey: 'fixture-conversation-secret',
    openaiFetch: async (_url, options) => {
      calls++;
      const sources = (JSON.parse(
        (JSON.parse(options!.body as string) as ProviderRequest).input[1].content,
      ) as SentInput).sources;
      assert.match(
        sources[0].evidence.map((part) => part.text).join(''),
        /빈 입력/,
      );
      assert.equal(sources[0].text, undefined);
      assert.doesNotMatch(
        JSON.stringify(sources),
        /unreviewed data|forged data|fixture-conversation-secret/,
      );
      return Response.json({
        status: 'completed',
        output: [
          {
            type: 'message',
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({
                  tasks: [
                    {
                      date: '2026-11-02',
                      title: '입력 오류 처리 논의',
                      issues: [{ sourceId: 'a0', summaries: [{ text: '빈 입력 처리 중 작업이 중단됨.', evidenceId: 'a0:e0' }] }],
                      verificationIds: [],
                      solutions: [{ sourceIds: ['a0'], workDetails: ['빈 입력을 구분하는 검사 방안을 논의함.'], remainingDetails: ['외부 동작 확인이 남아 있음.'] }],
                      remainingDetails: [],
                    },
                  ],
                }),
              },
            ],
          },
        ],
      });
    },
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const bootstrap = await fetch(origin + '/api/bootstrap');
  const cookie = bootstrap.headers.get('set-cookie')!.split(';')[0];
  const range = { start: '2026-11-02', end: '2026-11-06' };
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(origin + path, {
      method: 'POST',
      headers: {
        cookie,
        origin,
        'content-type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
    });
  assert.equal(
    (await post('/api/conversations', range, { cookie: '' })).status,
    401,
  );
  assert.equal(
    (
      await post('/api/conversations', range, {
        origin: 'https://evil.invalid',
      })
    ).status,
    403,
  );
  const listResponse = await post('/api/conversations', range);
  assert.equal(listResponse.status, 200);
  const list = (await listResponse.json()) as ConversationIndex;
  assert.equal(list.conversations.length, 1);
  assert.equal(
    (await post('/api/conversations/preview', { ...range, ids: ['../escape'] }))
      .status,
    400,
  );
  const response = await post('/api/conversations/preview', {
    ...range,
    ids: [list.conversations[0].id],
  });
  assert.equal(response.status, 200);
  const preview = (await response.json()) as ConversationPreview;
  assert.equal(calls, 0);
  await writeFile(
    file,
    raw.map((item) => JSON.stringify(item)).join('\n') +
      '\n' +
      JSON.stringify({
        ...raw[1],
        payload: {
          ...raw[1].payload,
          content: [{ type: 'input_text', text: 'unreviewed data' }],
        },
      }) +
      '\n',
  );
  const generated = await post('/api/generate', {
    ...range,
    commits: [],
    notes: {},
    conversationPreviewId: preview.previewId,
    conversations: [{ text: 'forged data' }],
  });
  assert.equal(generated.status, 200);
  assert.equal(calls, 1);
  const markdown = ((await generated.json()) as GeneratedDraft).entries[0].markdown;
  assert.match(
    markdown,
    /- 이슈\n  - 빈 입력 처리 중 작업이 중단됨\.\n- 해결\n  - 빈 입력을 구분하는 검사 방안을 논의함\.\n- 남은 작업\n  - 외부 동작 확인이 남아 있음\.\n- 참고\n  - Codex 대화/,
  );
  assert.doesNotMatch(markdown, /이 프로젝트 꼼꼼히 파악해봐/);
});

test('Claude HTTP flow freezes local excerpts and generates with Claude Code references only after explicit preview', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-claude-http-'));
  const claudeRoot = join(root, 'claude');
  const project = join(claudeRoot, 'fixture-project');
  const codexRoot = join(root, 'codex');
  const kiroRoot = join(root, 'kiro');
  await Promise.all([mkdir(project, { recursive: true }), mkdir(codexRoot), mkdir(kiroRoot)]);
  const native = '11111111-1111-4111-8111-111111111111';
  const file = join(project, native + '.jsonl');
  const range = { start: '2026-11-02', end: '2026-11-06' };
  const record = { type: 'user', cwd: root, sessionId: native, timestamp: '2026-11-02T02:00:00Z', message: { role: 'user', content: '빈 입력 처리 검토' } };
  const ignored = { ...record, type: 'assistant', cwd: project,
    session_id: '22222222-2222-4222-8222-222222222222',
    message: { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'text', text: 'ignored-tool-fixture' }] },
  };
  await writeFile(file, [ignored, record, ignored].map(value => JSON.stringify(value) + '\n').join(''));
  let calls = 0;
  const server = createApp({ root,
    conversationOptions: { claudeRoot, codexRoot, kiroRoot, listKiroSessions: async () => [] },
    openaiApiKey: 'fixture-claude-source',
    openaiFetch: async (_url, options) => {
      calls++;
      const sources = (JSON.parse((JSON.parse(options!.body as string) as ProviderRequest).input[1].content) as SentInput).sources;
      assert.equal(sources[0].source, 'claude');
      assert.match(sources[0].evidence[0].text, /빈 입력 처리 검토/);
      assert.doesNotMatch(JSON.stringify(sources), /changed-after-preview|fixture-claude-source|ignored-tool-fixture/);
      return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({
        tasks: [{ date: range.start, title: '입력 처리 검토', issues: [], solutions: [{ sourceIds: ['a0'], workDetails: ['빈 입력 처리 방안을 검토함.'], remainingDetails: [] }], verificationIds: [], remainingDetails: [] }],
      }) }] }] });
    },
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const bootstrap = await fetch(origin + '/api/bootstrap');
  const cookie = bootstrap.headers.get('set-cookie')!.split(';')[0];
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(origin + path, {
    method: 'POST', headers: { cookie, origin, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  assert.equal((await post('/api/conversations', range, { cookie: '' })).status, 401);
  assert.equal((await post('/api/conversations', range, { origin: 'https://evil.invalid' })).status, 403);
  const listed = (await (await post('/api/conversations', range)).json()) as ConversationIndex;
  assert.equal(listed.conversations.length, 1);
  assert.equal(listed.conversations[0].source, 'claude');
  const preview = (await (await post('/api/conversations/preview', { ...range, ids: [listed.conversations[0].id] })).json()) as ConversationPreview;
  assert.equal(calls, 0);
  assert.doesNotMatch(JSON.stringify(preview), /11111111-1111|fixture-project|ignored-tool-fixture/);
  await writeFile(file, JSON.stringify({ ...record, message: { role: 'user', content: 'changed-after-preview' } }) + '\n');
  const response = await post('/api/generate', { ...range, commits: [], notes: {}, conversationPreviewId: preview.previewId });
  assert.equal(response.status, 200);
  const result = (await response.json()) as GeneratedDraft;
  assert.match(result.entries[0].markdown, /Claude Code 대화/);
  assert.doesNotMatch(result.entries[0].markdown, /^- 검증$/m);
  assert.equal(calls, 1);
});

test('daily and weekly HTTP generation redact source fields after authorization and authoritative Git validation', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-outbound-redaction-'));
  const repository = 'fixture@example.invalid';
  const repo = join(root, repository);
  await mkdir(repo);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe', env: {
    ...process.env, GIT_AUTHOR_DATE: '2026-11-02T10:00:00+09:00', GIT_COMMITTER_DATE: '2026-11-02T10:00:00+09:00',
  } }).toString().trim();
  git('init', '-q');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  await writeFile(join(repo, 'worker.ts'), 'export const retryCount = 3;');
  git('add', '.');
  git('commit', '-qm', 'Fix password=fixture-subject-private');
  const requests: SentSource[][] = [];
  const server = createApp({ root, openaiApiKey: 'fixture', openaiFetch: async (_url, options) => {
    const body = (JSON.parse(options!.body as string) as ProviderRequest);
    requests.push((JSON.parse(body.input[1].content) as SentInput).sources);
    const value = body.text.format.name === 'weekly_summary'
      ? { work: [{ text: '입력 처리를 보완함', sourceIds: ['d0'] }], results: [], remaining: [] }
      : { tasks: [{ date: '2026-11-02', title: '입력 처리 보완', issues: [], solutions: [{ sourceIds: ['c0'], workDetails: ['입력 처리를 보완함'], remainingDetails: [] }, { sourceIds: ['n0', 'n1'], workDetails: [], remainingDetails: [] }], verificationIds: [], remainingDetails: [] }] };
    return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }] });
  } });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const boot = await fetch(origin + '/api/bootstrap');
  const cookie = boot.headers.get('set-cookie')!.split(';')[0];
  const range = { start: '2026-11-02', end: '2026-11-06' };
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(origin + path, {
    method: 'POST', headers: { cookie, origin, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const collected = await post('/api/collect', { ...range, repositories: [repository] });
  assert.equal(collected.status, 200);
  const { commits } = (await collected.json()) as Collection;
  const daily = { ...range, commits, notes: { [range.start]: '입력 처리 확인\nAPI_KEY=fixture-note-private' } };
  const weekly = { ...range, entries: [{ date: range.start, markdown: '입력 처리 확인\npassword=fixture-summary-private' }] };
  for (const [path, body] of [['/api/generate', daily], ['/api/summarize', weekly]] as [string, unknown][]) {
    assert.equal((await post(path, body, { cookie: '' })).status, 401);
    assert.equal((await post(path, body, { origin: 'https://evil.invalid' })).status, 403);
  }
  assert.equal(requests.length, 0);
  for (const [path, body] of [['/api/generate', daily], ['/api/summarize', weekly]] as [string, unknown][]) {
    const response = await post(path, body);
    assert.equal(response.status, 200);
    assert.doesNotMatch(JSON.stringify(await response.json()), /fixture-(?:subject|note|summary)-private|fixture@example\.invalid/);
  }
  assert.equal(requests.length, 2);
  assert.doesNotMatch(JSON.stringify(requests), /fixture-(?:subject|note|summary)-private|fixture@example\.invalid/);
  assert.match(JSON.stringify(requests), /입력 처리 확인/);
  assert.match(daily.commits[0].subject, /fixture-subject-private/);
  assert.match(daily.notes[range.start], /fixture-note-private/);
  assert.match(weekly.entries[0].markdown, /fixture-summary-private/);
});
