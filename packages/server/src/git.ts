import { readdir, realpath, stat } from 'node:fs/promises';
import { join, relative, isAbsolute, sep } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { kstDate, validateRange, requireValue } from '@weekly-worklog/shared';
import type { StatusError } from '@weekly-worklog/shared';
import type { Commit } from '@weekly-worklog/shared/types';
import { redactSensitiveText } from './redact.ts';

export interface Repository {
  id: string;
  name: string;
}
export interface CollectionDiagnostic {
  repository: string;
  status:
    | 'ok'
    | 'author-empty'
    | 'period-empty'
    | 'missing-author'
    | 'limit'
    | 'error';
  totalInPeriod: number | null;
  collected: number | null;
  latestCommitDate: string | null;
}
export interface CollectedCommit extends Commit {
  timestamp: string;
}
// Fields read from a commit sent back by the browser; readCommitContexts checks them.
interface CommitReference {
  repository: string;
  hash: string;
  date?: unknown;
  subject?: unknown;
}
type ErrorCode = { code?: unknown };
const isCommitReference = (value: unknown): value is CommitReference => {
  const commit = value as { repository?: unknown; hash?: unknown } | null;
  return (
    !!commit &&
    typeof commit.repository === 'string' &&
    typeof commit.hash === 'string' &&
    /^[a-f0-9]{40,64}$/.test(commit.hash)
  );
};

const execute = promisify(execFile);
const references = ['--branches', '--remotes', '--no-merges'];
const excludedDirectories = new Set([
  'node_modules',
  'vendor',
  'dist',
  'build',
  'coverage',
  'artifacts',
  'test-results',
  'playwright-report',
  '__pycache__',
  'venv',
]);
const git = async (cwd: string, args: string[]): Promise<string> =>
  (
    await execute(
      'git',
      ['--no-optional-locks', '--literal-pathspecs', ...args],
      {
        cwd,
        timeout: 20000,
        maxBuffer: 4 * 1024 * 1024,
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          USERPROFILE: process.env.USERPROFILE,
          XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
          GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL,
          GIT_TERMINAL_PROMPT: '0',
          GIT_CONFIG_NOSYSTEM: '1',
          // Block promisor fetches and all transports, regardless of repository configuration.
          GIT_NO_LAZY_FETCH: '1',
          GIT_ALLOW_PROTOCOL: '',
        },
      },
    )
  ).stdout;

export async function listRepositories(
  root: string,
): Promise<{ repositories: Repository[]; warnings: string[] }> {
  const canonicalRoot = await realpath(root);
  const repositories: Repository[] = [];
  const warnings: string[] = [];
  async function scan(parent: string, depth: number): Promise<void> {
    let directories;
    try {
      directories = await readdir(parent, { withFileTypes: true });
    } catch (error) {
      if (
        depth === 1 ||
        !['EACCES', 'EPERM', 'ENOENT', 'ENOTDIR'].includes(
          (error as ErrorCode).code as string,
        )
      )
        throw error;
      warnings.push(
        `${relative(canonicalRoot, parent).split(sep).join('/')}: 폴더가 없거나 읽을 수 없어 탐색에서 제외했어요.`,
      );
      return;
    }
    for (const directory of directories) {
      if (
        !directory.isDirectory() ||
        directory.name.startsWith('.') ||
        excludedDirectories.has(directory.name)
      )
        continue;
      const path = join(parent, directory.name);
      try {
        const marker = await stat(join(path, '.git'));
        if (marker.isDirectory() || marker.isFile()) {
          const id = relative(canonicalRoot, path).split(sep).join('/');
          repositories.push({ id, name: id });
        }
      } catch (error) {
        const { code } = error as ErrorCode;
        if (['EACCES', 'EPERM'].includes(code as string)) {
          warnings.push(
            `${relative(canonicalRoot, path).split(sep).join('/')}: 폴더를 읽을 수 없어 탐색에서 제외했어요.`,
          );
          continue;
        }
        if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
      }
      // shortcut: Scan three folder levels; use a narrower WORKLOG_ROOT for deeper repositories.
      if (depth < 3) await scan(path, depth + 1);
    }
  }
  await scan(canonicalRoot, 1);
  return {
    repositories: repositories.sort((a, b) => a.name.localeCompare(b.name)),
    warnings,
  };
}

// `selected`, `start` and `end` come from the request body and are validated here.
export async function collectCommits(
  root: string,
  selected: unknown,
  start: unknown,
  end: unknown,
): Promise<{
  commits: CollectedCommit[];
  warnings: string[];
  diagnostics: CollectionDiagnostic[];
}> {
  validateRange(start, end);
  requireValue(
    Array.isArray(selected) &&
      selected.length > 0 &&
      selected.length <= 20 &&
      selected.every(
        (id: unknown): id is string =>
          typeof id === 'string' && id.length <= 1024,
      ),
    '저장소를 1~20개 선택해주세요.',
  );
  requireValue(
    new Set(selected).size === selected.length,
    '중복된 저장소가 있어요.',
  );
  const { repositories, warnings } = await listRepositories(root);
  requireValue(
    selected.every((id) => repositories.some((r) => r.id === id)),
    '허용되지 않은 저장소예요.',
  );
  const canonicalRoot = await realpath(root);
  const commits: CollectedCommit[] = [];
  const diagnostics: CollectionDiagnostic[] = [];
  const period = [
    `--since-as-filter=${start}T00:00:00+09:00`,
    `--until=${end}T23:59:59+09:00`,
  ];
  for (const repository of selected) {
    const path = await realpath(join(canonicalRoot, repository));
    const location = relative(canonicalRoot, path);
    requireValue(
      location && !location.startsWith('..') && !isAbsolute(location),
      '저장소 경로를 확인해주세요.',
    );
    const diagnostic: CollectionDiagnostic = {
      repository,
      status: 'error',
      totalInPeriod: null,
      collected: null,
      latestCommitDate: null,
    };
    diagnostics.push(diagnostic);
    try {
      const total = (
        await git(path, ['rev-list', '--count', ...references, ...period, '--'])
      ).trim();
      requireValue(
        /^\d+$/.test(total) && Number.isSafeInteger(Number(total)),
        '기간 내 커밋 수를 확인하지 못했어요.',
      );
      diagnostic.totalInPeriod = Number(total);
      let email = '';
      try {
        email = (await git(path, ['config', 'user.email'])).trim();
      } catch (error) {
        if ((error as ErrorCode).code !== 1) throw error;
      }
      if (!email || email.length > 320) {
        diagnostic.status = 'missing-author';
        warnings.push(
          `${repository}: Git user.email 설정이 없어 건너뛰었어요.`,
        );
        continue;
      }
      if (diagnostic.totalInPeriod === 0) {
        const latest = (
          await git(path, [
            'log',
            ...references,
            '--no-show-signature',
            '--max-count=1',
            '--format=%cI',
            '--',
          ])
        ).trim();
        diagnostic.latestCommitDate = latest ? kstDate(latest) : null;
        diagnostic.collected = 0;
        diagnostic.status = 'period-empty';
        continue;
      }
      const output = await git(path, [
        'log',
        ...references,
        '--no-show-signature',
        '--max-count=501',
        '--fixed-strings',
        '--regexp-ignore-case',
        `--author=<${email}>`,
        ...period,
        '-z',
        '--format=%H%x00%cI%x00%ae%x00%s',
        '--',
      ]);
      const values = output.split('\0');
      if (values.at(-1) === '') values.pop();
      requireValue(values.length % 4 === 0, '커밋 결과를 해석할 수 없어요.');
      if (values.length / 4 > 500) {
        diagnostic.status = 'limit';
        warnings.push(
          `${repository}: 작성자 조건에 맞는 커밋이 500개를 넘어요. 기간을 줄여주세요.`,
        );
        continue;
      }
      const repositoryCommits: CollectedCommit[] = [];
      for (let i = 0; i < values.length; i += 4) {
        const [hash, timestamp, author, subject] = values.slice(i, i + 4);
        const date = kstDate(timestamp);
        if (
          author.toLowerCase() !== email.toLowerCase() ||
          // Both are validated date strings (validateRange above).
          date < (start as string) ||
          date > (end as string)
        )
          continue;
        requireValue(
          /^[a-f0-9]{40,64}$/.test(hash) && subject.length <= 12000,
          '커밋 형식을 확인해주세요.',
        );
        repositoryCommits.push({ hash, date, repository, subject, timestamp });
      }
      commits.push(...repositoryCommits);
      diagnostic.collected = repositoryCommits.length;
      diagnostic.status = repositoryCommits.length ? 'ok' : 'author-empty';
    } catch (error) {
      const failure = error as Partial<StatusError>;
      warnings.push(
        failure.status
          ? (failure.message as string)
          : `${repository}: Git 기록을 읽지 못했어요. 저장소 상태와 user.email을 확인해주세요.`,
      );
    }
  }
  return {
    commits: commits.sort(
      (a, b) =>
        a.timestamp.localeCompare(b.timestamp) ||
        a.repository.localeCompare(b.repository) ||
        a.hash.localeCompare(b.hash),
    ),
    warnings,
    diagnostics,
  };
}

const sourceExtensions =
  /\.(?:[cm]?js|jsx|tsx?|py|go|java|kt|css|scss|html|vue|svelte|rs|rb|sh|sql)$/i;
const maxCommitFiles = 40;
const maxCommitBody = 3000;
const maxCommitStats = 2000;
const maxCommitPatch = 12000;
const maxCommitContext = 18000;
const maxTotalContext = 480000;
function contextFile(path: string): boolean {
  return (
    path.length <= 1024 &&
    !/[\x00-\x1f\x7f]/.test(path) &&
    sourceExtensions.test(path) &&
    path
      .split('/')
      .every(
        (part) =>
          part &&
          part !== '..' &&
          !part.startsWith('.') &&
          !excludedDirectories.has(part) &&
          !/(?:secret|credential|password|private[-_]?key|\.min\.)/i.test(part),
      )
  );
}
function safeContext(text: string, limit: number): string {
  const clean = redactSensitiveText(text);
  const marker = '\n[길이 한도로 변경 내용 일부만 포함]';
  return clean.length <= limit
    ? clean
    : clean.slice(0, limit - marker.length) + marker;
}

export async function readCommitContexts(
  root: string,
  commits: unknown,
  start: unknown,
  end: unknown,
): Promise<Map<string, string>> {
  const deadline = Date.now() + 45000;
  validateRange(start, end);
  requireValue(
    Array.isArray(commits) &&
      commits.length > 0 &&
      commits.length <= 40 &&
      commits.every(isCommitReference),
    '상세 AI 초안은 커밋을 1~40개까지 분석할 수 있어요. 기간이나 저장소를 줄여주세요.',
  );
  const inventory = await collectCommits(
    root,
    [...new Set(commits.map((commit) => commit.repository))],
    start,
    end,
  );
  const allowed = new Map(
    inventory.commits.map((commit) => [
      `${commit.repository}\0${commit.hash}`,
      commit,
    ]),
  );
  const identities = new Set<string>();
  for (const commit of commits) {
    requireValue(
      Date.now() < deadline,
      '코드 분석 시간이 길어지고 있어요. 기간이나 저장소를 줄여주세요.',
    );
    const key = `${commit.repository}\0${commit.hash}`;
    const actual = allowed.get(key);
    requireValue(
      actual &&
        actual.date === commit.date &&
        actual.subject === commit.subject &&
        !identities.has(key),
      '커밋의 저장소·작성자·기간을 다시 확인해주세요. 커밋을 새로 불러온 뒤 시도해주세요.',
    );
    identities.add(key);
  }
  const canonicalRoot = await realpath(root);
  const contexts = new Map<string, string>();
  let total = 0;
  for (const commit of commits) {
    requireValue(
      Date.now() < deadline,
      '코드 분석 시간이 길어지고 있어요. 기간이나 저장소를 줄여주세요.',
    );
    const path = await realpath(join(canonicalRoot, commit.repository));
    const location = relative(canonicalRoot, path);
    requireValue(
      location && !location.startsWith('..') && !isAbsolute(location),
      '저장소 경로를 확인해주세요.',
    );
    let context;
    try {
      const base = [
        'show',
        '--no-show-signature',
        '--no-ext-diff',
        '--no-textconv',
        '--no-renames',
        '--no-color',
      ];
      const files = (
        await git(path, [
          ...base,
          '--format=',
          '--name-only',
          '-z',
          commit.hash,
          '--',
        ])
      )
        .split('\0')
        .filter(Boolean);
      const selected = files.filter(contextFile).slice(0, maxCommitFiles);
      const body = safeContext(
        await git(path, [
          'show',
          '-s',
          '--no-show-signature',
          '--format=%b',
          commit.hash,
          '--',
        ]),
        maxCommitBody,
      ).trim();
      const stats = selected.length
        ? safeContext(
            await git(path, [
              ...base,
              '--format=',
              '--numstat',
              commit.hash,
              '--',
              ...selected,
            ]),
            maxCommitStats,
          )
        : '';
      const snippets: string[] = [];
      let remainingPatch =
        maxCommitPatch -
        selected.reduce((size, file) => size + file.length + 4, 0);
      requireValue(
        !selected.length || Math.floor(remainingPatch / selected.length) >= 80,
        '변경 파일 경로가 너무 길어요.',
      );
      for (const [index, file] of selected.entries()) {
        requireValue(Date.now() < deadline, '코드 분석 시간 한도를 넘었어요.');
        const patch = await git(path, [
          ...base,
          '--format=',
          '--patch',
          '--unified=0',
          commit.hash,
          '--',
          file,
        ]);
        const changes = patch
          .split('\n')
          .filter(
            (line) => /^@@|^[+-]/.test(line) && !/^--- |^\+\+\+ /.test(line),
          )
          .join('\n');
        const remainingFiles = selected.length - index;
        const snippetLimit = Math.max(
          80,
          Math.floor(remainingPatch / remainingFiles),
        );
        const excerpt = safeContext(changes, snippetLimit);
        remainingPatch = Math.max(0, remainingPatch - excerpt.length);
        snippets.push(`${file}:\n${excerpt}`);
      }
      const patch = snippets.join('\n\n');
      context = `변경 파일: 전체 ${files.length}개 파일, 분석 ${selected.length}개 파일, ${files.length - selected.length}개 파일 제외(민감·생성·비소스 파일 또는 개수 한도).\n커밋 본문: ${body || '미기재'}\n파일별 추가·삭제 줄 수:\n${stats || '분석 대상 없음'}\n코드 변경 근거(일부):\n${patch || '분석 대상 없음'}`;
      context = safeContext(context, maxCommitContext);
    } catch {
      requireValue(
        false,
        '커밋 변경 내용을 읽지 못했거나 크기 한도를 넘었어요. 기간이나 저장소를 줄여 다시 시도해주세요.',
        400,
      );
    }
    requireValue(
      context.length <= maxCommitContext,
      '커밋 변경 내용의 길이 한도를 넘었어요.',
    );
    total += context.length;
    requireValue(
      total <= maxTotalContext,
      '코드 분석 자료가 480,000자를 넘어요. 기간이나 저장소를 줄여주세요.',
    );
    contexts.set(`${commit.repository}\0${commit.hash}`, context);
  }
  return contexts;
}
