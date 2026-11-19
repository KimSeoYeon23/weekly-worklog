import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  unlink,
  symlink,
  rm,
  chmod,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import {
  listRepositories,
  collectCommits,
  readCommitContexts,
} from '../src/git.ts';

test('real Git collection filters author, deduplicates refs and rejects paths', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-git-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repo = join(root, 'project');
  await mkdir(repo);
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo, stdio: 'pipe' }).toString().trim();
  git('init', '-q');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  await writeFile(join(repo, 'file.txt'), 'fixture');
  git('add', 'file.txt');
  const commit = (message: string, date: string, author: string) =>
    execFileSync('git', ['commit', '--allow-empty', '-qm', message], {
      cwd: repo,
      stdio: 'pipe',
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
        GIT_AUTHOR_NAME: 'Fixture',
        GIT_AUTHOR_EMAIL: author,
      },
    });
  commit(
    'first <b>literal</b>',
    '2026-11-02T00:01:00+09:00',
    'fixture@example.invalid',
  );
  git('branch', 'same-commit');
  commit('other author', '2026-11-03T09:00:00+09:00', 'other@example.invalid');
  commit(
    'outside range',
    '2026-11-09T09:00:00+09:00',
    'fixture@example.invalid',
  );
  await symlink(tmpdir(), join(root, 'escape'));
  const { repositories } = await listRepositories(root);
  assert.deepEqual(
    repositories.map((r) => r.id),
    ['project'],
  );
  const result = await collectCommits(
    root,
    ['project'],
    '2026-11-02',
    '2026-11-06',
  );
  assert.equal(result.commits.length, 1);
  assert.equal(result.commits[0].subject, 'first <b>literal</b>');
  assert.equal(result.commits[0].date, '2026-11-02');
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.diagnostics, [
    {
      repository: 'project',
      status: 'ok',
      totalInPeriod: 2,
      collected: 1,
      latestCommitDate: null,
    },
  ]);
  await assert.rejects(() =>
    collectCommits(root, ['../project'], '2026-11-02', '2026-11-06'),
  );
  await assert.rejects(() =>
    collectCommits(root, ['escape'], '2026-11-02', '2026-11-06'),
  );
});

function fixtureRepository(root: string, name: string, email = 'fixture@example.invalid') {
  const path = join(root, name);
  mkdirSync(path, { recursive: true });
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: path, stdio: 'pipe' }).toString().trim();
  git('init', '-q');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', email);
  return {
    path,
    git,
    commit(subject: string, date: string, author = email) {
      execFileSync('git', ['commit', '--allow-empty', '-qm', subject], {
        cwd: path,
        stdio: 'pipe',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'Fixture',
          GIT_COMMITTER_NAME: 'Fixture',
          GIT_AUTHOR_EMAIL: author,
          GIT_COMMITTER_EMAIL: author,
          GIT_AUTHOR_DATE: date,
          GIT_COMMITTER_DATE: date,
        },
      });
    },
  };
}

test('discovers nested repositories and worktrees without dependency folders or symbolic links', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-nested-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const parent = fixtureRepository(root, 'project');
  const web = fixtureRepository(root, 'project/web');
  fixtureRepository(root, 'group/project/api');
  fixtureRepository(root, 'project/node_modules/dependency');
  fixtureRepository(root, 'project/dist/generated');
  fixtureRepository(root, '.hidden/repository');
  fixtureRepository(root, 'deep/a/b/ignored');
  parent.commit('parent', '2026-11-02T10:00:00+09:00');
  web.commit('web', '2026-11-02T11:00:00+09:00', 'FIXTURE@EXAMPLE.INVALID');
  parent.git(
    'worktree',
    'add',
    '-qb',
    'fixture-worktree',
    join(root, 'worktree'),
  );
  await symlink(web.path, join(root, 'linked-web'));
  const { repositories: list } = await listRepositories(root);
  assert.deepEqual(
    list.map((repo) => repo.id),
    ['group/project/api', 'project', 'project/web', 'worktree'],
  );
  assert.equal(
    list.find((repo) => repo.id === 'project/web')!.name,
    'project/web',
  );
  const result = await collectCommits(
    root,
    ['project', 'project/web'],
    '2026-11-02',
    '2026-11-06',
  );
  assert.equal(result.commits.length, 2);
  assert.equal(
    result.diagnostics.find((item) => item.repository === 'project/web')!
      .collected,
    1,
  );
  for (const path of [
    'project/../project/web',
    'linked-web',
    'project/node_modules/dependency',
    'deep/a/b/ignored',
  ]) {
    await assert.rejects(() =>
      collectCommits(root, [path], '2026-11-02', '2026-11-06'),
    );
  }
});

test('diagnoses author exclusion, empty period, empty history, missing config and broken Git separately', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-diagnostics-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  fixtureRepository(root, 'other-author').commit(
    'other',
    '2026-11-03T09:00:00+09:00',
    'other@example.invalid',
  );
  fixtureRepository(root, 'outside').commit(
    'outside',
    '2026-10-30T09:00:00+09:00',
  );
  fixtureRepository(root, 'empty');
  const missing = fixtureRepository(root, 'missing');
  missing.commit('no config', '2026-11-03T09:00:00+09:00');
  missing.git('config', 'user.email', '');
  await mkdir(join(root, 'broken/.git'), { recursive: true });
  const result = await collectCommits(
    root,
    ['other-author', 'outside', 'empty', 'missing', 'broken'],
    '2026-11-02',
    '2026-11-06',
  );
  assert.equal(result.commits.length, 0);
  const byName = Object.fromEntries(
    result.diagnostics.map((item) => [item.repository, item]),
  );
  assert.equal(byName['other-author'].status, 'author-empty');
  assert.equal(byName['other-author'].totalInPeriod, 1);
  assert.equal(byName['other-author'].collected, 0);
  assert.equal(byName.outside.status, 'period-empty');
  assert.equal(byName.outside.latestCommitDate, '2026-10-30');
  assert.equal(byName.empty.status, 'period-empty');
  assert.equal(byName.empty.latestCommitDate, null);
  assert.equal(byName.missing.status, 'missing-author');
  assert.equal(byName.missing.collected, null);
  assert.equal(byName.broken.status, 'error');
  assert.equal(byName.broken.totalInPeriod, null);
  assert.equal(result.warnings.length, 2);
  assert.doesNotMatch(
    JSON.stringify(result),
    /fixture@example\.invalid|other@example\.invalid/,
  );
});

test('reports matching-commit limit as incomplete rather than a verified zero', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-limit-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repo = fixtureRepository(root, 'busy');
  repo.commit('start', '2026-11-02T09:00:00+09:00');
  const tree = repo.git('rev-parse', 'HEAD^{tree}');
  let parent = repo.git('rev-parse', 'HEAD');
  for (let i = 1; i <= 500; i++) {
    parent = execFileSync(
      'git',
      ['commit-tree', tree, '-p', parent, '-m', `fixture ${i}`],
      {
        cwd: repo.path,
        stdio: 'pipe',
        env: {
          ...process.env,
          GIT_AUTHOR_DATE: '2026-11-02T10:00:00+09:00',
          GIT_COMMITTER_DATE: '2026-11-02T10:00:00+09:00',
        },
      },
    )
      .toString()
      .trim();
  }
  repo.git('update-ref', 'HEAD', parent);
  const result = await collectCommits(
    root,
    ['busy'],
    '2026-11-02',
    '2026-11-06',
  );
  assert.equal(result.diagnostics[0].status, 'limit');
  assert.equal(result.diagnostics[0].totalInPeriod, 501);
  assert.equal(result.diagnostics[0].collected, null);
  assert.equal(result.commits.length, 0);
  assert.equal(result.warnings.length, 1);
});

test('unreadable child folders warn without blocking valid repositories', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-unreadable-'));
  const unreadable = join(root, 'unreadable');
  await mkdir(unreadable);
  t.after(async () => {
    await chmod(unreadable, 0o700);
    await rm(root, { recursive: true, force: true });
  });
  fixtureRepository(root, 'valid').commit('valid', '2026-11-02T09:00:00+09:00');
  await chmod(unreadable, 0o000);
  const inventory = await listRepositories(root);
  assert.deepEqual(
    inventory.repositories.map((repo) => repo.id),
    ['valid'],
  );
  assert.equal(inventory.warnings.length, 1);
  assert.match(inventory.warnings[0], /unreadable/);
  const result = await collectCommits(
    root,
    ['valid'],
    '2026-11-02',
    '2026-11-06',
  );
  assert.equal(result.commits.length, 1);
  assert.equal(result.warnings.length, 1);
  await chmod(root, 0o000);
  try {
    await assert.rejects(
      () => listRepositories(root),
      (error) => (error as NodeJS.ErrnoException).code === 'EACCES',
    );
  } finally {
    await chmod(root, 0o700);
  }
});

test('reads bounded committed context and excludes credentials, generated files and working-tree edits', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-context-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repo = fixtureRepository(root, 'project');
  await mkdir(join(repo.path, 'src'));
  await mkdir(join(repo.path, 'dist'));
  await writeFile(
    join(repo.path, 'src/worker.ts'),
    'export const retryLimit = 3;\nconst apiKey = "fixture-private-key";\n// fixture-person@example.invalid\nconst key = `-----BEGIN PRIVATE KEY-----\nfixture-opaque-block\n-----END PRIVATE KEY-----`;\n',
  );
  await writeFile(join(repo.path, '.env'), 'SECRET=fixture-env-secret');
  await writeFile(
    join(repo.path, 'dist/generated.js'),
    'fixture-generated-secret',
  );
  repo.git('add', '.');
  repo.commit(
    'Harden worker\n\nHandle retry limits safely.',
    '2026-11-02T10:00:00+09:00',
  );
  const commits = (
    await collectCommits(root, ['project'], '2026-11-02', '2026-11-06')
  ).commits;
  await writeFile(join(repo.path, 'src/worker.ts'), 'uncommitted-private-edit');
  const contexts = await readCommitContexts(
    root,
    commits,
    '2026-11-02',
    '2026-11-06',
  );
  const context = contexts.get(`project\0${commits[0].hash}`)!;
  assert.match(context, /Handle retry limits safely/);
  assert.match(context, /src\/worker\.ts/);
  assert.match(context, /retryLimit = 3/);
  assert.match(context, /3개 파일/);
  assert.match(context, /2개 파일 제외/);
  assert.doesNotMatch(
    context,
    /fixture-private-key|fixture-env-secret|fixture-generated-secret|fixture-person@example\.invalid|fixture-opaque-block|uncommitted-private-edit/,
  );
  assert(context.length <= 6000);
  for (const change of [
    { hash: 'f'.repeat(40) },
    { repository: '../project' },
    { date: '2026-11-03' },
    { subject: 'spoofed' },
  ])
    await assert.rejects(() =>
      readCommitContexts(
        root,
        [{ ...commits[0], ...change }],
        '2026-11-02',
        '2026-11-06',
      ),
    );
  await assert.rejects(() =>
    readCommitContexts(root, commits, '2026-10-26', '2026-10-30'),
  );
  repo.commit('other', '2026-11-03T10:00:00+09:00', 'other@example.invalid');
  await assert.rejects(() =>
    readCommitContexts(
      root,
      [
        {
          ...commits[0],
          hash: repo.git('rev-parse', 'HEAD'),
          date: '2026-11-03',
          subject: 'other',
        },
      ],
      '2026-11-02',
      '2026-11-06',
    ),
  );
});

test('context limits, literal pathspecs and disabled external diff hold for large or unusual files', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-context-limit-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repo = fixtureRepository(root, 'project');
  await writeFile(
    join(repo.path, ':(glob)*.ts'),
    'export const literal = true;',
  );
  await writeFile(
    join(repo.path, 'large.ts'),
    Array.from(
      { length: 300 },
      (_, i) => `export const value${i} = ${i};`,
    ).join('\n'),
  );
  repo.git('add', '.');
  repo.commit('Large change', '2026-11-02T10:00:00+09:00');
  repo.git('config', 'diff.external', 'false');
  repo.git('config', 'diff.fixture.textconv', 'false');
  await writeFile(
    join(repo.path, '.git/info/attributes'),
    '*.ts diff=fixture\n',
  );
  const commits = (
    await collectCommits(root, ['project'], '2026-11-02', '2026-11-06')
  ).commits;
  const contexts = await readCommitContexts(
    root,
    commits,
    '2026-11-02',
    '2026-11-06',
  );
  const text = contexts.get(`project\0${commits[0].hash}`)!;
  assert.match(text, /literal = true/);
  assert.match(text, /일부/);
  assert(text.length <= 6000);
  await assert.rejects(() =>
    readCommitContexts(
      root,
      Array<(typeof commits)[number]>(41).fill(commits[0]),
      '2026-11-02',
      '2026-11-06',
    ),
  );
});

test('allows total context above the former 60,000 character budget', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-context-budget-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repo = fixtureRepository(root, 'project');
  for (let index = 0; index < 14; index++) {
    await writeFile(
      join(repo.path, 'large.ts'),
      Array.from(
        { length: 400 },
        (_, line) => `export const value${line} = ${line + index};`,
      ).join('\n'),
    );
    repo.git('add', '.');
    repo.commit(
      `Change ${index}\n\n${'Detailed context line. '.repeat(100)}`,
      '2026-11-02T10:00:00+09:00',
    );
  }
  const { commits } = await collectCommits(
    root,
    ['project'],
    '2026-11-02',
    '2026-11-06',
  );
  const contexts = await readCommitContexts(root, commits, '2026-11-02', '2026-11-06');
  assert([...contexts.values()].reduce((sum, text) => sum + text.length, 0) > 60000);
});

test('redacts refresh/session credentials and email-bearing file labels from final context', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-context-redaction-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repo = fixtureRepository(root, 'project');
  await writeFile(join(repo.path, 'fixture-person@example.invalid.ts'), 'export const maximumAttempts = 3;');
  await writeFile(join(repo.path, 'auth.ts'), 'const refreshToken = "fixture-refresh-value";\nconst refresh_token = "fixture-refresh-snake";\nconst sessionId = "fixture-session-value";\nconst token = "fixture-token-value";\n');
  repo.git('add', '.');
  repo.commit('Credentials fixture', '2026-11-02T10:00:00+09:00');
  const { commits } = await collectCommits(root, ['project'], '2026-11-02', '2026-11-06');
  const contexts = await readCommitContexts(root, commits, '2026-11-02', '2026-11-06');
  const context = contexts.get(`project\0${commits[0].hash}`)!;
  assert.match(context, /maximumAttempts = 3/);
  assert.doesNotMatch(context, /fixture-person@example\.invalid|fixture-refresh-value|fixture-refresh-snake|fixture-session-value|fixture-token-value/);
});

test('missing partial-clone objects fail without executing a configured remote helper', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-no-lazy-fetch-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repo = fixtureRepository(root, 'project');
  await writeFile(join(repo.path, 'worker.ts'), 'export const retryCount = 3;');
  repo.git('add', '.');
  repo.commit('Retry handling', '2026-11-02T10:00:00+09:00');
  const blob = repo.git('rev-parse', 'HEAD:worker.ts');
  const marker = join(root, 'remote-helper-ran');
  const helper = join(root, 'remote-helper');
  await writeFile(helper, `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(marker)}, 'executed');\nprocess.exit(1);\n`, { mode: 0o700 });
  repo.git('config', 'core.repositoryformatversion', '1');
  repo.git('config', 'extensions.partialClone', 'origin');
  repo.git('config', 'remote.origin.promisor', 'true');
  repo.git('config', 'remote.origin.partialclonefilter', 'blob:none');
  repo.git('config', 'remote.origin.url', `ext::${helper}`);
  repo.git('config', 'protocol.ext.allow', 'always');
  await unlink(join(repo.path, '.git', 'objects', blob.slice(0, 2), blob.slice(2)));

  const { commits } = await collectCommits(root, ['project'], '2026-11-02', '2026-11-06');
  assert.equal(commits.length, 1);
  await assert.rejects(
    () => readCommitContexts(root, commits, '2026-11-02', '2026-11-06'),
    /커밋 변경 내용을 읽지 못했거나 크기 한도를 넘었어요/,
  );
  await assert.rejects(() => readFile(marker), { code: 'ENOENT' });
});

test('Git subprocesses exclude server secrets and force offline reads while preserving user configuration', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worklog-git-environment-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repo = fixtureRepository(root, 'project');
  await writeFile(join(repo.path, 'worker.ts'), 'export const retryCount = 3;');
  repo.git('add', '.');
  repo.commit('Retry handling', '2026-11-02T10:00:00+09:00');
  repo.git('config', '--unset', 'user.email');
  const home = join(root, 'home');
  const xdg = join(root, 'config');
  const bin = join(root, 'bin');
  await Promise.all([mkdir(home), mkdir(join(xdg, 'git'), { recursive: true }), mkdir(bin)]);
  await writeFile(join(home, '.gitconfig'), '[user]\nemail = fixture@example.invalid\n');
  await writeFile(join(xdg, 'git', 'config'), '[core]\nquotepath = false\n');
  const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  const log = join(root, 'git-environment.jsonl');
  const secretNames = ['OPENAI_API_KEY', 'NOTION_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'WORKLOG_PRIVATE_VALUE'];
  await writeFile(join(bin, 'git'), `#!${process.execPath}
const {appendFileSync} = require('node:fs');
const {spawnSync} = require('node:child_process');
appendFileSync(${JSON.stringify(log)}, JSON.stringify({
  secretsPresent: ${JSON.stringify(secretNames)}.filter(key => Object.hasOwn(process.env, key)),
  noLazyFetch: process.env.GIT_NO_LAZY_FETCH,
  allowedProtocols: process.env.GIT_ALLOW_PROTOCOL,
  homePreserved: process.env.HOME === ${JSON.stringify(home)},
  xdgPreserved: process.env.XDG_CONFIG_HOME === ${JSON.stringify(xdg)}
}) + '\\n');
const result = spawnSync(${JSON.stringify(realGit)}, process.argv.slice(2), {stdio: 'inherit'});
process.exit(result.status ?? 1);
`, { mode: 0o700 });
  const script = `
import assert from 'node:assert/strict';
import {collectCommits, readCommitContexts} from ${JSON.stringify(new URL('../src/git.ts', import.meta.url).href)};
const {commits} = await collectCommits(${JSON.stringify(root)}, ['project'], '2026-11-02', '2026-11-06');
assert.equal(commits.length, 1);
const contexts = await readCommitContexts(${JSON.stringify(root)}, commits, '2026-11-02', '2026-11-06');
assert.match([...contexts.values()][0], /retryCount = 3/);
`;
  execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    stdio: 'pipe',
    timeout: 20000,
    env: {
      ...process.env,
      ...Object.fromEntries(secretNames.map(name => [name, 'fixture-private-value'])),
      PATH: `${bin}:${process.env.PATH}`,
      HOME: home,
      XDG_CONFIG_HOME: xdg,
      GIT_CONFIG_GLOBAL: join(home, '.gitconfig'),
      GIT_NO_LAZY_FETCH: '0',
      GIT_ALLOW_PROTOCOL: 'ext:file:https',
    },
  });
  const calls = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>);
  assert(calls.length > 0);
  for (const call of calls) {
    assert.deepEqual(call.secretsPresent, []);
    assert.equal(call.noLazyFetch, '1');
    assert.equal(call.allowedProtocols, '');
    assert.equal(call.homePreserved, true);
    assert.equal(call.xdgPreserved, true);
  }
});
