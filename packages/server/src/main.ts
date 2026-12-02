import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  listRepositories,
  collectCommits,
  readCommitContexts,
} from './git.ts';
import { createNotion } from './notion.ts';
import { createDraftGenerator, parseContextWindow } from './ai-draft.ts';
import { createConversationStore } from './conversations.ts';
import type { ConversationOptions } from './conversations.ts';
import { requireValue, validateRange } from '@weekly-worklog/shared';
import type { StatusError } from '@weekly-worklog/shared';

interface AppOptions {
  root?: string;
  token?: string;
  parentId?: string;
  resumeParentId?: string;
  openaiApiKey?: string;
  openaiModel?: string;
  openaiContextWindow?: number;
  openaiFetch?: typeof fetch;
  notionFetch?: typeof fetch;
  conversationOptions?: Omit<ConversationOptions, 'root'>;
}
// Any value JSON.parse can return.
type JsonValue = Record<string, unknown> | unknown[] | string | number | boolean | null;

// Repository root (this file is packages/server/src/main.ts): WORKLOG_ROOT resolves from here.
const directory = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
// The web package's static files and esbuild output. Only the files in `assets` are served.
const webDirectory = resolve(directory, 'packages/web');
const maxRequestBytes = 2 * 1024 * 1024;
const assets: Record<string, [file: string, contentType: string]> = {
  '/': ['public/index.html', 'text/html'],
  '/app.css': ['dist/app.css', 'text/css'],
  '/app.js': ['dist/app.js', 'text/javascript'],
  '/favicon.svg': ['public/favicon.svg', 'image/svg+xml'],
  // Pretendard (Hangul and Latin, every weight in one variable file), served from the installed package.
  '/fonts/PretendardVariable.woff2': ['node_modules/pretendard/dist/web/variable/woff2/PretendardVariable.woff2', 'font/woff2'],
};

export function createApp({
  root = resolve(directory, '..'),
  token,
  parentId,
  resumeParentId,
  openaiApiKey,
  openaiModel,
  openaiContextWindow,
  openaiFetch,
  notionFetch,
  conversationOptions,
}: AppOptions = {}) {
  const session = randomBytes(32).toString('hex');
  const notion = createNotion({ token, parentId, resumeParentId, fetchImpl: notionFetch });
  const conversations = createConversationStore({
    ...conversationOptions,
    root,
  });
  const draftGenerator = createDraftGenerator({
    apiKey: openaiApiKey,
    model: openaiModel,
    contextWindow: openaiContextWindow,
    fetchImpl: openaiFetch,
    loadCommitContexts: (commits, start, end) =>
      readCommitContexts(root, commits, start, end),
    loadConversationSources: (id, range) => conversations.getSources(id, range),
  });
  return createServer(async (req, res) => {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    const json = (status: number, data: unknown) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
      });
      res.end(JSON.stringify(data));
    };
    try {
      const port = req.socket.localPort;
      const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
      requireValue(
        hosts.includes(req.headers.host as string),
        '허용되지 않은 호스트예요.',
        403,
      );
      const origin = `http://${req.headers.host}`;
      requireValue(
        !req.headers.origin || req.headers.origin === origin,
        '다른 사이트에서는 접근할 수 없어요.',
        403,
      );
      requireValue(
        !['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'] as string),
        '같은 출처에서만 접근할 수 있어요.',
        403,
      );
      // Node always sets url and method on server requests.
      const url = new URL(req.url as string, origin);
      requireValue(
        ['GET', 'POST'].includes(req.method as string),
        '지원하지 않는 요청이에요.',
        405,
      );
      if (url.pathname === '/api/bootstrap' && req.method === 'GET') {
        const inventory = await listRepositories(root);
        res.setHeader(
          'Set-Cookie',
          `worklog_session=${session}; HttpOnly; SameSite=Strict; Path=/`,
        );
        return json(200, {
          repositories: inventory.repositories,
          repositoryWarnings: inventory.warnings,
          rootLabel: basename(resolve(root)),
          notionConfigured: notion.configured,
          aiConfigured:
            typeof openaiApiKey === 'string' && Boolean(openaiApiKey.trim()),
        });
      }
      if (url.pathname.startsWith('/api/')) {
        const cookie =
          (req.headers.cookie ?? '')
            .split(';')
            .map((c) => c.trim())
            .find((c) => c.startsWith('worklog_session='))
            ?.slice('worklog_session='.length) ?? '';
        requireValue(
          /^[a-f0-9]{64}$/.test(cookie) &&
            timingSafeEqual(Buffer.from(cookie), Buffer.from(session)),
          '앱을 새로고침한 뒤 다시 시도해주세요.',
          401,
        );
        if (['/api/notion', '/api/notion/entries'].includes(url.pathname) && req.method === 'GET') {
          const range = {
            start: url.searchParams.get('start'),
            end: url.searchParams.get('end'),
          };
          validateRange(range.start, range.end);
          return json(200, url.pathname === '/api/notion/entries'
            ? await notion.readWeek(range)
            : { page: await notion.findWeek(range) });
        }
        if (req.method === 'POST') {
          requireValue(
            req.headers.origin === origin,
            '요청 출처를 확인할 수 없어요.',
            403,
          );
          requireValue(
            req.headers['content-type']?.split(';')[0].trim() ===
              'application/json',
            'JSON 요청만 사용할 수 있어요.',
            415,
          );
          requireValue(
            Number(req.headers['content-length'] ?? 0) <= maxRequestBytes,
            '요청 내용이 너무 커요.',
            413,
          );
          let size = 0;
          const chunks: Buffer[] = [];
          for await (const chunk of req as AsyncIterable<Buffer>) {
            size += chunk.length;
            requireValue(
              size <= maxRequestBytes,
              '요청 내용이 너무 커요.',
              413,
            );
            chunks.push(chunk);
          }
          let body: JsonValue;
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as JsonValue;
          } catch {
            requireValue(false, '요청 내용을 읽을 수 없어요.');
          }
          requireValue(
            body && typeof body === 'object' && !Array.isArray(body),
            '요청 형식을 확인해주세요.',
          );
          if (url.pathname === '/api/collect')
            return json(
              200,
              await collectCommits(
                root,
                body.repositories,
                body.start,
                body.end,
              ),
            );
          if (url.pathname === '/api/publish/preview')
            return json(200, await notion.previewPublication(body));
          if (url.pathname === '/api/publish')
            return json(200, await notion.confirmPublication(body));
          if (url.pathname === '/api/generate')
            return json(200, await draftGenerator.generate(body));
          if (url.pathname === '/api/summarize')
            return json(200, await draftGenerator.summarize(body));
          if (url.pathname === '/api/resume/preview')
            return json(200, await notion.previewResume(body));
          if (url.pathname === '/api/resume')
            return json(200, await draftGenerator.resume({ ...notion.resumeInput(body.previewId), names: body.names }));
          if (url.pathname === '/api/resume/notion')
            return json(200, await notion.createResumePage(body));
          if (url.pathname === '/api/conversations')
            return json(200, await conversations.list(body));
          if (url.pathname === '/api/conversations/preview')
            return json(200, conversations.preview(body));
        }
        return json(404, { error: '요청한 기능을 찾을 수 없어요.' });
      }
      requireValue(
        req.method === 'GET' && Object.hasOwn(assets, url.pathname),
        '페이지를 찾을 수 없어요.',
        404,
      );
      const [file, contentType] = assets[url.pathname];
      const content = await readFile(resolve(webDirectory, file));
      res.writeHead(200, {
        'Content-Type': contentType.startsWith('font/')
          ? contentType
          : `${contentType}; charset=utf-8`,
      });
      res.end(content);
    } catch (error) {
      const failure = error as Partial<StatusError>;
      if (!res.headersSent)
        json(failure.status ?? 500, {
          error: failure.status
            ? failure.message
            : '요청을 처리하지 못했어요. 서버 설정을 확인해주세요.',
        });
      else res.end();
    }
  });
}

export function startServer() {
  const port = Number(process.env.PORT ?? 4317);
  requireValue(
    Number.isInteger(port) && port >= 1024 && port <= 65535,
    'PORT는 1024~65535 사이로 지정해주세요.',
  );
  const root = resolve(directory, process.env.WORKLOG_ROOT ?? '..');
  const server = createApp({
    root,
    token: process.env.NOTION_TOKEN,
    parentId: process.env.NOTION_PARENT_PAGE_ID,
    resumeParentId: process.env.NOTION_RESUME_PARENT_PAGE_ID,
    openaiApiKey: process.env.OPENAI_API_KEY,
    openaiModel: process.env.OPENAI_MODEL || undefined,
    openaiContextWindow: parseContextWindow(process.env.OPENAI_CONTEXT_WINDOW),
  });
  server.on('error', () => {
    console.error('서버를 시작하지 못했어요. 포트 사용 여부를 확인해주세요.');
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () =>
    console.log(`주간 업무 정리: http://127.0.0.1:${port}`),
  );
  return server;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  startServer();
}
