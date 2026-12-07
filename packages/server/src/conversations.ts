import { readdir, realpath, lstat, open } from 'node:fs/promises';
import { constants } from 'node:fs';
import type { Stats } from 'node:fs';
import { join, resolve, relative, isAbsolute, sep } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { StringDecoder } from 'node:string_decoder';
import {
  requireValue, validateRange, MAX_CONVERSATIONS,
} from '@weekly-worklog/shared';
import { listRepositories } from './git.ts';
import { redactSensitiveText } from './redact.ts';

export type ConversationProvider = 'codex' | 'kiro' | 'claude' | 'gemini' | 'antigravity';
export interface ConversationSource {
  source: ConversationProvider;
  project: string;
  title: string;
  date: string;
  text: string;
  messageCount: number;
  truncated: boolean;
}
export interface ConversationItem {
  id: string;
  source: ConversationProvider;
  project: string;
  title: string;
  dates: string[];
  messageCount: number;
  characters: number;
  truncated: boolean;
}
interface Candidate {
  path: string;
  base: string;
  source: ConversationProvider;
  stat: Stats;
  sessionId?: string;
  format?: 'v3';
  project?: string | null;
}
interface ReadState {
  bytes: number;
  maxBytes: number;
  truncated: boolean;
  stopReason?: 'bytes' | 'time';
}
interface Message {
  role: 'user' | 'assistant';
  time: string;
  text: string;
}
interface Bucket {
  messages: Message[];
  truncated: boolean;
}
interface Snapshot {
  sources: ConversationSource[];
  range: string;
  expires: number;
  timer: NodeJS.Timeout;
}
// Range fields straight from a request; validateRange checks them before use.
interface UncheckedRange {
  start?: unknown;
  end?: unknown;
}
// Local records are untrusted. These types list the fields the parser reads; it checks
// what it relies on, and a record that breaks an expectation fails only its own file.
// String fields are typed `string` for Array.includes membership checks.
interface ContentPart {
  type?: string;
  text?: unknown;
  kind?: string;
  data?: unknown;
}
type Parts = (ContentPart | null)[];
interface ConversationLine {
  [field: string]: unknown;
  type?: string;
  kind?: string;
  source?: unknown;
  timestamp?: unknown;
  created_at?: unknown;
  cwd?: unknown;
  content?: unknown;
  tool_calls?: unknown;
  sessionId?: unknown;
  session_id?: unknown;
  origin?: { kind?: unknown } | null;
  payload?: {
    [field: string]: unknown;
    type?: string;
    role?: string;
    cwd?: unknown;
    content?: unknown;
    turnId?: unknown;
  };
  message?: { [field: string]: unknown; content?: unknown };
  data?: { [field: string]: unknown; content?: unknown; meta?: { timestamp?: unknown } | null };
}
interface KiroSessionGroup {
  cwd?: unknown;
  complete?: unknown;
  sessions?: unknown;
}
export interface ConversationOptions {
  root: string;
  codexRoot?: string;
  kiroRoot?: string;
  kiroV3Root?: string;
  claudeRoot?: string;
  geminiRoot?: string;
  antigravityRoot?: string;
  listKiroSessions?: () => Promise<unknown>;
  now?: () => number;
  maxFileBytes?: number;
  maxTotalBytes?: number;
  readTimeoutMs?: number;
}

const execute = promisify(execFile);
// The type argument only names the expected shape; the check is the same for every caller.
const record = <T extends object = Record<string, unknown>>(value: unknown): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const opaqueId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const nativeId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value);
const labels: Record<ConversationProvider, string> = { codex: 'Codex', kiro: 'Kiro', claude: 'Claude Code', gemini: 'Gemini CLI', antigravity: 'Antigravity' };
const defaultMaxFileBytes = 256 * 1024 * 1024;
const defaultMaxTotalBytes = 1024 * 1024 * 1024;
const defaultReadTimeoutMs = 45000;
const formatByteLimit = (value: number): string =>
  value >= 1024 * 1024 * 1024 && value % (1024 * 1024 * 1024) === 0
    ? `${value / (1024 * 1024 * 1024)}GiB`
    : value >= 1024 * 1024
      ? `${Math.round(value / (1024 * 1024))}MiB`
      : `${value}B`;
const ttl = 15 * 60 * 1000;
const within = (root: string, path: string): boolean => {
  const part = relative(root, path);
  return (
    part === '' ||
    (part !== '..' && !part.startsWith('..' + sep) && !isAbsolute(part))
  );
};

async function defaultKiroSessions(): Promise<unknown[]> {
  const { stdout } = await execute(
    'kiro-cli',
    ['chat', '--list-sessions', '--all-cwds', '--format', 'json'],
    { timeout: 25000, maxBuffer: 2 * 1024 * 1024 },
  );
  const value: unknown = JSON.parse(stdout);
  requireValue(
    Array.isArray(value) || record(value),
    'Kiro 대화 목록 형식을 확인하지 못했어요.',
  );
  return Array.isArray(value) ? value : [value];
}

function timeValue(value: unknown): number | null {
  const ms =
    typeof value === 'number'
      ? value < 100000000000
        ? value * 1000
        : value
      : typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)
        ? Date.parse(value)
        : NaN;
  return Number.isFinite(ms) && ms >= 946684800000 && ms < 4102444800000
    ? ms
    : null;
}
function cleanText(value: unknown): { text: string; truncated: boolean } {
  if (
    typeof value !== 'string' ||
    /^\s*(?:# AGENTS\.md instructions|<environment_context>|<INSTRUCTIONS>)/.test(
      value,
    )
  )
    return { text: '', truncated: false };
  let fence: string | null = null;
  const visible: string[] = [];
  for (const line of value.split('\n')) {
    const marker = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (
        marker &&
        marker[1][0] === fence[0] &&
        marker[1].length >= fence.length &&
        !marker[2].trim()
      )
        fence = null;
    } else if (marker) {
      fence = marker[1];
      visible.push('[코드 블록 제외]');
    } else visible.push(line);
  }
  let text = visible.join('\n');
  text = redactSensitiveText(text)
    .replace(
      /\b[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\b/gi,
      '[식별자 제외]',
    )
    .replaceAll(homedir(), '~')
    .trim();
  if (!text.replace(/\[[^\]\n]*제외\]/g, '').trim())
    return { text: '', truncated: true };
  return { text, truncated: text !== value.trim() };
}

async function* linesFrom(
  candidate: Pick<Candidate, 'path' | 'base' | 'stat'>,
  deadline: number,
  state: ReadState,
  fileLimit = defaultMaxFileBytes,
  now: () => number = Date.now,
): AsyncGenerator<string[]> {
  requireValue(
    within(candidate.base, await realpath(candidate.path)),
    '대화 파일 경로를 확인하지 못했어요.',
  );
  const file = await open(
    candidate.path,
    constants.O_RDONLY | constants.O_NOFOLLOW,
  );
  try {
    const stat = await file.stat();
    requireValue(
      stat.isFile() &&
        stat.ino === candidate.stat.ino &&
        stat.dev === candidate.stat.dev &&
        stat.size <= fileLimit,
      '대화 파일을 확인하지 못했어요.',
    );
    const stream = file.createReadStream({ autoClose: false, highWaterMark: 256 * 1024 });
    const decoder = new StringDecoder('utf8');
    let pending = '';
    let dropped = false;
    let bytes = 0;
    try {
      for await (const chunk of stream) {
        if (now() >= deadline) {
          state.stopReason = 'time';
          state.truncated = true;
          break;
        }
        if (bytes + chunk.length > state.maxBytes) {
          state.stopReason = 'bytes';
          state.truncated = true;
          break;
        }
        bytes += chunk.length;
        state.bytes = bytes;
        const pieces = decoder.write(chunk).split('\n');
        const batch: string[] = [];
        for (let i = 0; i < pieces.length; i++) {
          if (!dropped && pending.length + pieces[i].length <= 512 * 1024)
            pending += pieces[i];
          else {
            pending = '';
            dropped = true;
            state.truncated = true;
          }
          if (i < pieces.length - 1) {
            if (!dropped && pending.trim()) batch.push(pending);
            pending = '';
            dropped = false;
          }
        }
        if (batch.length) yield batch;
      }
      if (!state.stopReason) {
        const tail = decoder.end();
        if (!dropped && pending.length + tail.length <= 512 * 1024) {
          pending += tail;
          if (pending.trim()) yield [pending];
        } else {
          state.truncated = true;
        }
      }
    } finally {
      stream.destroy();
    }
  } finally {
    await file.close();
  }
}

async function codexCandidates(
  root: string,
): Promise<{ files: Candidate[]; truncated: boolean }> {
  const canonical = await realpath(root);
  const queue: [string, number][] = [[canonical, 0]];
  const files: Candidate[] = [];
  for (let i = 0; i < queue.length && i < 3000 && files.length < 10000; i++) {
    const [directory, depth] = queue[i];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory() && depth < 4) queue.push([path, depth + 1]);
      else if (entry.isFile() && entry.name.endsWith('.jsonl'))
        files.push({
          path,
          base: canonical,
          source: 'codex',
          stat: await lstat(path),
        });
    }
  }
  return { files, truncated: queue.length >= 3000 || files.length >= 10000 };
}

async function claudeCandidates(
  root: string,
): Promise<{ files: Candidate[]; truncated: boolean }> {
  const base = await realpath(root);
  const files: Candidate[] = [];
  let directories = 0;
  let truncated = false;
  for (const project of await readdir(base, { withFileTypes: true })) {
    if (!project.isDirectory() || project.isSymbolicLink()) continue;
    if (++directories > 3000) return { files, truncated: true };
    try {
      for (const file of await readdir(join(base, project.name), {
        withFileTypes: true,
      })) {
        if (
          !file.isFile() || file.isSymbolicLink() ||
          !file.name.endsWith('.jsonl') || !nativeId(file.name.slice(0, -6))
        ) continue;
        const path = join(base, project.name, file.name);
        files.push({
          path, base, source: 'claude',
          sessionId: file.name.slice(0, -6).toLowerCase(),
          stat: await lstat(path),
        });
        if (files.length >= 10000) return { files, truncated: true };
      }
    } catch {
      truncated = true;
    }
  }
  return { files, truncated };
}

async function kiroV3Candidates(
  root: string,
  projectFor: (cwd: unknown) => Promise<string | null>,
): Promise<{ files: Candidate[]; partial: boolean }> {
  let base: string;
  try {
    base = await realpath(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { files: [], partial: false };
    throw error;
  }
  const files: Candidate[] = [];
  let partial = false;
  let count = 0;
  let bytes = 0;
  const deadline = Date.now() + 5000;
  for (const workspace of await readdir(base, { withFileTypes: true })) {
    if (
      !workspace.isDirectory() ||
      workspace.isSymbolicLink() ||
      !/^[a-f0-9]{16}$/i.test(workspace.name)
    )
      continue;
    let sessions;
    try {
      sessions = await readdir(join(base, workspace.name), {
        withFileTypes: true,
      });
    } catch {
      partial = true;
      continue;
    }
    for (const session of sessions) {
      if (
        !session.isDirectory() ||
        session.isSymbolicLink() ||
        !session.name.startsWith('sess_') ||
        !nativeId(session.name.slice(5))
      )
        continue;
      if (++count > 2000 || bytes >= 16 * 1024 * 1024 || Date.now() >= deadline)
        return { files, partial: true };
      const directory = join(base, workspace.name, session.name);
      const path = join(directory, 'session.json');
      const state: ReadState = {
        bytes: 0,
        maxBytes: Math.min(1024 * 1024, 16 * 1024 * 1024 - bytes),
        truncated: false,
      };
      try {
        const stat = await lstat(path);
        requireValue(
          stat.isFile() && !stat.isSymbolicLink() && stat.size <= 1024 * 1024,
          'Kiro 메타데이터를 확인해주세요.',
        );
        let text = '';
        for await (const batch of linesFrom(
          { path, base, stat },
          deadline,
          state,
          1024 * 1024,
        ))
          text += batch.join('');
        requireValue(!state.truncated, 'Kiro 메타데이터를 확인해주세요.');
        const metadata: unknown = JSON.parse(text);
        requireValue(
          record(metadata) &&
            Array.isArray(metadata.workspacePaths) &&
            metadata.workspacePaths.length > 0 &&
            metadata.workspacePaths.length <= 20,
          'Kiro 작업 폴더를 확인해주세요.',
        );
        const projects = await Promise.all(
          metadata.workspacePaths.map(projectFor),
        );
        if (projects.some((project) => project === null)) continue;
        const messagePath = join(directory, 'messages.jsonl');
        let messageStat;
        try {
          messageStat = await lstat(messagePath);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
          throw error;
        }
        requireValue(
          messageStat.isFile() && !messageStat.isSymbolicLink(),
          'Kiro 대화 파일을 확인해주세요.',
        );
        files.push({
          path: messagePath,
          base,
          source: 'kiro',
          format: 'v3',
          project: projects[0],
          stat: messageStat,
        });
      } catch {
        partial = true;
      } finally {
        bytes += state.bytes;
      }
    }
  }
  return { files, partial };
}

async function geminiCandidates(
  root: string,
  projectFor: (cwd: unknown) => Promise<string | null>,
  hashedRoot: (hash: string) => Promise<string | null>,
): Promise<{ files: Candidate[]; partial: boolean }> {
  let base: string;
  try {
    base = await realpath(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { files: [], partial: false };
    throw error;
  }
  const files: Candidate[] = [];
  let partial = false;
  let directories = 0;
  const deadline = Date.now() + 5000;
  for (const entry of await readdir(base, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    if (++directories > 3000 || Date.now() >= deadline) return { files, partial: true };
    const directory = join(base, entry.name);
    try {
      // Current Gemini CLI names a project folder by slug and records its root in a marker;
      // older versions named it by the SHA-256 of the root path.
      let projectRoot: string | null = null;
      const marker = join(directory, '.project_root');
      try {
        const stat = await lstat(marker);
        requireValue(stat.isFile() && stat.size <= 4096, 'Gemini 작업 폴더를 확인해주세요.');
        const state: ReadState = { bytes: 0, maxBytes: 4096, truncated: false };
        projectRoot = '';
        for await (const batch of linesFrom({ path: marker, base, stat }, deadline, state, 4096))
          projectRoot += batch.join('');
        requireValue(!state.truncated, 'Gemini 작업 폴더를 확인해주세요.');
        projectRoot = projectRoot.trim();
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        if (/^[a-f0-9]{64}$/.test(entry.name)) projectRoot = await hashedRoot(entry.name);
      }
      const project = await projectFor(projectRoot);
      if (project === null) continue;
      // Subagent sessions are kept in per-session subfolders of `chats`, which are not read.
      for (const file of await readdir(join(directory, 'chats'), { withFileTypes: true })) {
        if (!file.isFile() || !/^session-[\w-]+\.jsonl?$/.test(file.name)) continue;
        const path = join(directory, 'chats', file.name);
        files.push({ path, base, source: 'gemini', project, stat: await lstat(path) });
        if (files.length >= 10000) return { files, partial: true };
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') partial = true;
    }
  }
  return { files, partial };
}

interface GeminiMessage {
  [field: string]: unknown;
  id: string;
}
const geminiMessage = (value: unknown): value is GeminiMessage =>
  record<GeminiMessage>(value) && typeof value.id === 'string' && !('$patch' in value);
// Visible text of a Gemini content value: a string, a part or a list of them, without thoughts.
const geminiText = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map(geminiText).join('')
      : record<ContentPart & { thought?: unknown }>(content) && typeof content.text === 'string' && !content.thought
        ? content.text
        : '';

// Replays a Gemini CLI session the way the CLI loads it: JSONL records with rewinds, patches
// and metadata updates, or else one legacy JSON object spread over several lines.
function geminiSession(
  lines: string[],
): { messages: GeminiMessage[]; malformed: boolean; subagent: boolean } | null {
  const messages = new Map<string, GeminiMessage>();
  const setAll = (list: unknown) => {
    if (Array.isArray(list)) for (const item of list) if (geminiMessage(item)) messages.set(item.id, item);
  };
  let metadata: Record<string, unknown> = {};
  let malformed = false;
  for (const line of lines) {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      malformed = true;
      continue;
    }
    if (!record(value)) continue;
    if (typeof value.$rewindTo === 'string') {
      const ids = [...messages.keys()];
      const index = ids.indexOf(value.$rewindTo);
      if (index === -1) messages.clear();
      else for (const id of ids.slice(index)) messages.delete(id);
    } else if (record(value.$patch)) {
      const patch = value.$patch;
      for (const update of [patch, ...(Array.isArray(patch.updates) ? patch.updates : [])]) {
        if (!record(update) || typeof update.id !== 'string' || update.content === undefined) continue;
        const message = messages.get(update.id);
        if (message) message.content = update.content;
      }
      if (Array.isArray(patch.removeIds))
        for (const id of patch.removeIds) if (typeof id === 'string') messages.delete(id);
      if (Array.isArray(patch.orderIds))
        for (const id of patch.orderIds) {
          const message = typeof id === 'string' ? messages.get(id) : undefined;
          if (message) {
            messages.delete(message.id);
            messages.set(message.id, message);
          }
        }
    } else if (geminiMessage(value)) messages.set(value.id, value);
    else if (record(value.$set)) {
      if (Array.isArray(value.$set.messages)) {
        messages.clear();
        setAll(value.$set.messages);
      }
      metadata = { ...metadata, ...value.$set };
    } else if (typeof value.sessionId === 'string' && typeof value.projectHash === 'string') {
      metadata = { ...metadata, ...value };
      setAll(value.messages);
    }
  }
  if (typeof metadata.sessionId !== 'string' || typeof metadata.projectHash !== 'string') {
    let value: unknown;
    try {
      value = JSON.parse(lines.join('\n'));
    } catch {
      return null;
    }
    if (!record(value) || typeof value.sessionId !== 'string') return null;
    messages.clear();
    setAll(value.messages);
    metadata = value;
    malformed = false;
  }
  return { messages: [...messages.values()], malformed, subagent: metadata.kind === 'subagent' };
}

const antigravityUserText = (content: string): string => {
  const requests = [...content.matchAll(/<USER_REQUEST>\r?\n?([\s\S]*?)\r?\n?<\/USER_REQUEST>/g)]
    .map((match) => match[1].trim())
    .filter(Boolean);
  if (requests.length > 0) return requests.join('\n\n');
  return content.trimStart().startsWith('<') ? '' : content.trim();
};

async function antigravityCandidates(
  root: string,
  projectFor: (cwd: unknown) => Promise<string | null>,
): Promise<{ files: Candidate[]; partial: boolean }> {
  let base: string;
  try {
    base = await realpath(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { files: [], partial: false };
    throw error;
  }
  const dbPath = join(base, 'conversation_summaries.db');
  try {
    const dbStat = await lstat(dbPath);
    if (!dbStat.isFile() || dbStat.isSymbolicLink()) return { files: [], partial: true };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { files: [], partial: false };
    throw error;
  }
  const files: Candidate[] = [];
  let partial = false;
  const deadline = Date.now() + 5000;
  const db = new DatabaseSync(dbPath, { readOnly: true });
  let rows: Record<string, unknown>[];
  try {
    rows = db
      .prepare(
        `SELECT conversation_id, workspace_uris, parent_conversation_id, nesting_depth
         FROM conversation_summaries
         ORDER BY last_modified_time DESC
         LIMIT 3000`,
      )
      .all() as Record<string, unknown>[];
  } finally {
    db.close();
  }
  for (const row of rows) {
    if (Date.now() >= deadline) return { files, partial: true };
    const conversationId = row.conversation_id;
    if (!nativeId(conversationId)) {
      partial = true;
      continue;
    }
    if (
      (typeof row.parent_conversation_id === 'string' && row.parent_conversation_id !== '') ||
      Number(row.nesting_depth) > 0
    ) {
      continue;
    }
    let uris: unknown;
    try {
      uris = typeof row.workspace_uris === 'string' ? JSON.parse(row.workspace_uris) : null;
    } catch {
      partial = true;
      continue;
    }
    if (!Array.isArray(uris)) {
      partial = true;
      continue;
    }
    let project: string | null = null;
    for (const uri of uris) {
      if (typeof uri !== 'string' || !uri.startsWith('file://')) continue;
      let fsPath: string;
      try {
        fsPath = fileURLToPath(uri);
      } catch {
        continue;
      }
      const matched = await projectFor(fsPath);
      if (matched !== null) {
        project = matched;
        break;
      }
    }
    if (project === null) continue;
    const transcriptPath = join(base, 'brain', conversationId, '.system_generated', 'logs', 'transcript.jsonl');
    try {
      const stat = await lstat(transcriptPath);
      if (!stat.isFile() || stat.isSymbolicLink()) {
        partial = true;
        continue;
      }
      files.push({ path: transcriptPath, base, source: 'antigravity', project, stat });
      if (files.length >= 10000) return { files, partial: true };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') partial = true;
    }
  }
  return { files, partial };
}

export function createConversationStore({
  root,
  codexRoot = join(
    process.env.CODEX_HOME || join(homedir(), '.codex'),
    'sessions',
  ),
  kiroRoot = join(
    process.env.KIRO_HOME || join(homedir(), '.kiro'),
    'sessions',
    'cli',
  ),
  kiroV3Root = resolve(kiroRoot, '..'),
  claudeRoot = join(
    process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'),
    'projects',
  ),
  // Gemini CLI treats GEMINI_CLI_HOME as the home directory that holds `.gemini`.
  geminiRoot = join(process.env.GEMINI_CLI_HOME || homedir(), '.gemini', 'tmp'),
  antigravityRoot = process.env.ANTIGRAVITY_HOME || join(homedir(), '.gemini', 'antigravity-cli'),
  listKiroSessions = defaultKiroSessions,
  now = Date.now,
  maxFileBytes = defaultMaxFileBytes,
  maxTotalBytes = defaultMaxTotalBytes,
  readTimeoutMs = defaultReadTimeoutMs,
  // The default keeps the old behavior: a missing root fails when a list is requested.
}: ConversationOptions = {} as ConversationOptions) {
  let index = new Map<string, { item: ConversationItem; sources: ConversationSource[] }>();
  let indexRange = '';
  let indexTime = 0;
  let listing = false;
  const snapshots = new Map<string, Snapshot>();
  const rangeKey = ({ start, end }: UncheckedRange) => `${start}:${end}`;
  function clearSnapshot(id: string) {
    clearTimeout(snapshots.get(id)?.timer);
    snapshots.delete(id);
  }

  async function list(range: UncheckedRange & { repositories?: unknown }) {
    validateRange(range.start, range.end);
    const repositories = range.repositories ?? [];
    requireValue(
      Array.isArray(repositories) &&
        repositories.length <= 20 &&
        repositories.every((id: unknown): id is string => typeof id === 'string') &&
        new Set(repositories).size === repositories.length,
      '대화를 찾을 저장소를 확인해주세요.',
    );
    requireValue(
      !listing,
      '대화를 불러오는 중이에요. 잠시 후 다시 시도해주세요.',
      409,
    );
    listing = true;
    try {
      const canonicalRoot = await realpath(root);
      const inventory = await listRepositories(canonicalRoot);
      const repoRoots: { id: string; path: string }[] = [];
      try {
        const rootGit = await lstat(join(canonicalRoot, '.git'));
        if (rootGit.isDirectory() || rootGit.isFile())
          repoRoots.push({ id: '.', path: canonicalRoot });
      } catch {}
      for (const item of inventory.repositories) {
        try {
          const repoPath = await realpath(join(canonicalRoot, item.id));
          if (within(canonicalRoot, repoPath))
            repoRoots.push({ id: item.id, path: repoPath });
        } catch {}
      }
      repoRoots.sort((a, b) => b.path.length - a.path.length || a.id.localeCompare(b.id));
      let scopes = [canonicalRoot];
      if (repositories.length) {
        requireValue(
          repositories.every((id) =>
            inventory.repositories.some((item) => item.id === id),
          ),
          '허용되지 않은 저장소예요.',
        );
        scopes = await Promise.all(
          repositories.map((id) => realpath(join(canonicalRoot, id))),
        );
        requireValue(
          scopes.every((path) => within(canonicalRoot, path)),
          '저장소 경로를 확인해주세요.',
        );
      }
      async function projectFor(cwd: unknown): Promise<string | null> {
        if (
          typeof cwd !== 'string' ||
          !isAbsolute(cwd) ||
          cwd.length > 4096 ||
          /[\x00-\x1f\x7f]/.test(cwd)
        )
          return null;
        let path;
        try {
          path = await realpath(cwd);
        } catch {
          return null;
        }
        if (!scopes.some((scope) => within(scope, path))) return null;
        const repo = repoRoots.find((item) => within(item.path, path));
        return repo ? repo.id : relative(canonicalRoot, path).split(sep).join('/') || '.';
      }
      let hashes: Map<string, string> | undefined;
      // ponytail: matches only sessions started at the root or a repository root; a legacy
      // folder for a subfolder is skipped until Gemini CLI migrates it to a marked slug folder.
      async function hashedRoot(hash: string): Promise<string | null> {
        hashes ??= new Map(
          [canonicalRoot, ...inventory.repositories.map((item) => join(canonicalRoot, item.id))]
            .map((path) => [createHash('sha256').update(path).digest('hex'), path]),
        );
        return hashes.get(hash) ?? null;
      }
      const warnings: string[] = [];
      let candidates: Candidate[] = [];
      try {
        const found = await codexCandidates(codexRoot);
        candidates.push(...found.files);
        if (found.truncated)
          warnings.push('Codex: 탐색 한도로 일부 기록을 확인하지 못했어요.');
      } catch {
        warnings.push(
          'Codex: 로컬 대화 기록을 읽지 못했어요. 저장 폴더와 접근 권한을 확인해주세요.',
        );
      }
      try {
        const found = await claudeCandidates(claudeRoot);
        candidates.push(...found.files);
        if (found.truncated)
          warnings.push('Claude Code: 탐색 한도나 접근 문제로 일부 기록을 확인하지 못했어요.');
      } catch {
        warnings.push('Claude Code: 로컬 대화 기록을 읽지 못했어요. 저장 폴더와 접근 권한을 확인해주세요.');
      }
      try {
        const base = await realpath(kiroRoot);
        const groups = await listKiroSessions();
        requireValue(Array.isArray(groups), 'Kiro 목록 형식을 확인해주세요.');
        let unsupported = 0;
        for (const group of groups as (KiroSessionGroup | null)[]) {
          const project = await projectFor(group?.cwd);
          // A null group has no cwd, so projectFor returned null and the loop continued.
          if (project === null || !Array.isArray(group!.sessions)) continue;
          if (group!.complete === false)
            warnings.push('Kiro V2: 일부 세션 목록을 확인하지 못했어요.');
          for (const session of group!.sessions as ({ sessionId?: unknown } | null)[]) {
            if (!nativeId(session?.sessionId)) {
              unsupported++;
              continue;
            }
            const path = join(base, session!.sessionId + '.jsonl');
            try {
              const stat = await lstat(path);
              if (stat.isFile() && !stat.isSymbolicLink())
                candidates.push({ path, base, source: 'kiro', project, stat });
              else unsupported++;
            } catch {
              unsupported++;
            }
          }
        }
        if (unsupported)
          warnings.push(
            `Kiro V2: 현재 지원하는 로컬 형식으로 읽을 수 없는 기록 ${unsupported}개를 제외했어요.`,
          );
      } catch {
        warnings.push(
          'Kiro V2: CLI 대화 목록을 읽지 못했어요. kiro-cli 설치와 로컬 기록을 확인해주세요.',
        );
      }
      try {
        const v3 = await kiroV3Candidates(kiroV3Root, projectFor);
        candidates.push(...v3.files);
        if (v3.partial)
          warnings.push(
            'Kiro V3: 일부 로컬 기록의 형식·권한·탐색 한도를 확인하지 못했어요.',
          );
      } catch {
        warnings.push('Kiro V3: 로컬 대화 저장소를 읽지 못했어요.');
      }
      try {
        const found = await geminiCandidates(geminiRoot, projectFor, hashedRoot);
        candidates.push(...found.files);
        if (found.partial)
          warnings.push('Gemini CLI: 일부 로컬 기록의 형식·권한·탐색 한도를 확인하지 못했어요.');
      } catch {
        warnings.push('Gemini CLI: 로컬 대화 기록을 읽지 못했어요. 저장 폴더와 접근 권한을 확인해주세요.');
      }
      try {
        const found = await antigravityCandidates(antigravityRoot, projectFor);
        candidates.push(...found.files);
        if (found.partial)
          warnings.push('Antigravity: 일부 로컬 기록의 형식·권한·탐색 한도를 확인하지 못했어요.');
      } catch {
        warnings.push('Antigravity: 로컬 대화 기록을 읽지 못했어요. 저장 폴더와 접근 권한을 확인해주세요.');
      }
      const earliest = Date.parse(`${range.start}T00:00:00+09:00`);
      const latest = Date.parse(`${range.end}T00:00:00+09:00`) + 24 * 60 * 60 * 1000;
      // Files last modified inside the range come first so files modified later,
      // which may only partly overlap the range, cannot use up the read limits.
      const later = (item: Candidate) => Number(item.stat.mtimeMs >= latest);
      candidates = candidates
        .filter((item) => item.stat.mtimeMs >= earliest)
        .sort((a, b) => later(a) - later(b) || b.stat.mtimeMs - a.stat.mtimeMs);
      if (candidates.length > 200)
        warnings.push(
          '대화 탐색 한도로 기록 200개만 확인했어요. 일부 대화가 빠질 수 있습니다.',
        );
      const limitedCandidates = candidates.slice(0, 200);
      const next = new Map<string, { item: ConversationItem; sources: ConversationSource[] }>();
      let bytes = 0;
      let failures = 0;
      let listLimited = false;
      let stopReason: 'bytes' | 'time' | null = null;
      let unreadAfterStop = 0;
      const deadline = now() + readTimeoutMs;
      for (let candidateIndex = 0; candidateIndex < limitedCandidates.length; candidateIndex++) {
        const candidate = limitedCandidates[candidateIndex];
        if (next.size >= 200) {
          listLimited = true;
          break;
        }
        if (candidate.stat.size > maxFileBytes) {
          failures++;
          continue;
        }
        if (bytes >= maxTotalBytes) {
          stopReason = 'bytes';
          unreadAfterStop = limitedCandidates.length - candidateIndex;
          break;
        }
        if (now() >= deadline) {
          stopReason = 'time';
          unreadAfterStop = limitedCandidates.length - candidateIndex;
          break;
        }
        const state: ReadState = {
          truncated: false,
          bytes: 0,
          maxBytes: Math.min(maxFileBytes, maxTotalBytes - bytes),
        };
        try {
          const groups = new Map<string, { title: string; buckets: Map<string, Bucket> }>();
          let project = candidate.project ?? null;
          let cwd: unknown = null;
          let promptTime: number | null = null;
          let pendingSay: { text: unknown; timestamp: number | null; turnId: unknown } | null = null;
          let recognized = false;
          const packed = (messages: Message[]) =>
            messages
              .map(
                (item) =>
                  `${item.role === 'user' ? '사용자' : 'AI 응답(미검증)'} ${item.time}\n${item.text}`,
              )
              .join('\n\n');
          const add = (role: Message['role'], text: unknown, timestamp: number | null) => {
            if (project === null || timestamp === null) return;
            const local = new Date(
              timestamp + 9 * 60 * 60 * 1000,
            ).toISOString();
            const date = local.slice(0, 10);
            // Both are date strings after validateRange at the top of list().
            if (date < (range.start as string) || date > (range.end as string)) return;
            const clean = cleanText(text);
            if (!clean.text) return;
            if (!groups.has(project) && next.size + groups.size >= 200) {
              listLimited = true;
              return;
            }
            const group = groups.get(project) ?? { title: '', buckets: new Map<string, Bucket>() };
            if (!group.title && role === 'user')
              group.title = clean.text
                .split('\n')[0]
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 80);
            const bucket: Bucket = group.buckets.get(date) ?? {
              messages: [],
              truncated: false,
            };
            bucket.messages.push({
              role,
              time: local.slice(11, 16),
              text: clean.text,
            });
            bucket.truncated ||= clean.truncated;
            group.buckets.set(date, bucket);
            groups.set(project, group);
          };
          // Gemini sessions are replayed whole after reading, since later records can change earlier messages.
          const lines: string[] = [];
          readLoop: for await (const batch of linesFrom(candidate, deadline, state, maxFileBytes, now)) {
            for (const line of batch) {
            if (candidate.source === 'gemini') {
              lines.push(line);
              continue;
            }
            let value: unknown;
            try {
              value = JSON.parse(line);
            } catch {
              state.truncated = true;
              continue;
            }
            if (!record<ConversationLine>(value)) continue;
            let role: Message['role'];
            let text: unknown;
            let timestamp: number | null;
            if (candidate.source === 'codex') {
              if (value.type === 'session_meta') {
                recognized = true;
                cwd = value.payload?.cwd;
                project = await projectFor(cwd);
                if (project === null) break readLoop;
                continue;
              }
              if (
                value.type === 'turn_context' &&
                value.payload?.cwd &&
                cwd &&
                resolve(value.payload.cwd as string) !== resolve(cwd as string)
              ) {
                project = null;
                groups.clear();
                state.truncated = true;
                break readLoop;
              }
              const message = value.payload;
              if (
                value.type !== 'response_item' ||
                !record(message) ||
                message.type !== 'message' ||
                !['user', 'assistant'].includes(message.role as string) ||
                message.channel === 'analysis' ||
                (message.phase && message.phase !== 'final_answer')
              )
                continue;
              recognized = true;
              role = message.role as Message['role'];
              timestamp = timeValue(value.timestamp);
              text = Array.isArray(message.content)
                ? (message.content as Parts)
                    .filter(
                      (part) =>
                        ['input_text', 'output_text'].includes(part?.type as string) &&
                        typeof part!.text === 'string',
                    )
                    .map((part) => part!.text)
                    .join('\n')
                : '';
            } else if (candidate.source === 'claude') {
              if (
                !['user', 'assistant'].includes(value.type as string) ||
                value.isSidechain || value.isMeta || value.isSynthetic || value.isCompactSummary ||
                (value.origin !== undefined && value.origin?.kind !== 'human') ||
                value.parent_tool_use_id || value.parentToolUseId ||
                value.agentId || value.agent_id
              )
                continue;
              recognized = true;
              // Ignored records must not invalidate or set the scope of visible messages.
              const message = value.message;
              if (
                !record<NonNullable<ConversationLine['message']>>(message) || message.role !== value.type ||
                value.toolUseResult !== undefined || value.tool_use_result !== undefined ||
                value.error || value.isApiErrorMessage || value.aborted ||
                (value.type === 'assistant' && message.stop_reason !== 'end_turn') ||
                (Array.isArray(message.content) && (message.content as Parts).some(
                  (part) => ['tool_use', 'tool_result'].includes(part?.type as string),
                ))
              )
                continue;
              text = typeof message.content === 'string'
                ? message.content
                : Array.isArray(message.content)
                  ? (message.content as Parts)
                    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
                    .map((part) => part!.text).join('\n')
                  : '';
              if (!(text as string).trim() || /^\s*<(?:local-command-caveat|local-command-stdout|command-name|command-message|system-reminder|task-notification)\b/.test(text as string))
                continue;
              // The transcript's sessionId takes precedence over other session_id metadata.
              const session = value.sessionId === undefined ? value.session_id : value.sessionId;
              if (
                !nativeId(session) || session.toLowerCase() !== candidate.sessionId ||
                typeof value.cwd !== 'string' || !isAbsolute(value.cwd) ||
                value.cwd.length > 4096 || /[\x00-\x1f\x7f]/.test(value.cwd)
              ) {
                project = null;
                groups.clear();
                state.truncated = true;
                break readLoop;
              }
              if (cwd === null || resolve(value.cwd) !== resolve(cwd as string)) {
                cwd = value.cwd;
                project = await projectFor(cwd);
                if (project === null) break readLoop;
              }
              role = value.type as Message['role'];
              timestamp = timeValue(value.timestamp);
            } else if (candidate.source === 'antigravity') {
              if (value.type === 'USER_INPUT' && value.source === 'USER_EXPLICIT') {
                recognized = true;
                if (typeof value.content !== 'string') continue;
                text = antigravityUserText(value.content);
                if (!text) continue;
                role = 'user';
                timestamp = timeValue(value.created_at);
              } else if (value.type === 'PLANNER_RESPONSE' && value.source === 'MODEL') {
                recognized = true;
                if (Array.isArray(value.tool_calls) && value.tool_calls.length > 0) continue;
                if (typeof value.content !== 'string' || !value.content.trim()) continue;
                role = 'assistant';
                text = value.content;
                timestamp = timeValue(value.created_at);
              } else if (value.type === 'SYSTEM_MESSAGE' || value.type === 'GENERIC') {
                recognized = true;
                continue;
              } else continue;
            } else if (candidate.format === 'v3') {
              const message = value.payload;
              if (!record(message)) continue;
              if (message.type === 'user') {
                recognized = true;
                pendingSay = null;
                role = 'user';
                text = message.content;
                timestamp = timeValue(value.timestamp);
              } else if (message.type === 'turn_start') {
                pendingSay = null;
                continue;
              } else if (
                message.type === 'assistant' &&
                message.operationType === 'Say'
              ) {
                pendingSay = {
                  text: message.content,
                  timestamp: timeValue(value.timestamp),
                  turnId: message.turnId,
                };
                continue;
              } else if (message.type === 'turn_end') {
                const final = pendingSay;
                pendingSay = null;
                if (
                  !final ||
                  message.stopReason !== 'end_turn' ||
                  final.turnId !== message.turnId
                )
                  continue;
                recognized = true;
                role = 'assistant';
                text = final.text;
                timestamp = final.timestamp;
              } else continue;
            } else {
              if (
                !['Prompt', 'AssistantMessage'].includes(value.kind as string) ||
                !record(value.data) ||
                !Array.isArray(value.data.content)
              )
                continue;
              recognized = true;
              if (value.kind === 'Prompt')
                promptTime = timeValue(value.data.meta?.timestamp);
              if (
                value.kind === 'AssistantMessage' &&
                (value.data.content as Parts).some((part) => part?.kind === 'toolUse')
              )
                continue;
              role = value.kind === 'Prompt' ? 'user' : 'assistant';
              timestamp = timeValue(value.data.meta?.timestamp) ?? promptTime;
              text = (value.data.content as Parts)
                .filter(
                  (part) =>
                    part?.kind === 'text' && typeof part.data === 'string',
                )
                .map((part) => part!.data)
                .join('\n');
            }
            add(role, text, timestamp);
            }
          }
          if (state.stopReason) {
            stopReason = state.stopReason;
            unreadAfterStop = limitedCandidates.length - candidateIndex;
            failures++;
          } else {
            if (candidate.source === 'gemini') {
              const session = geminiSession(lines);
              if (session) {
                recognized = true;
                state.truncated ||= session.malformed;
                for (const message of session.subagent ? [] : session.messages) {
                  const role = message.type === 'user' ? 'user' : message.type === 'gemini' ? 'assistant' : null;
                  // Replies that call tools are intermediate steps, like other providers' tool turns.
                  if (!role || (Array.isArray(message.toolCalls) && message.toolCalls.length)) continue;
                  // displayContent is what the user typed, before referenced files were expanded.
                  const text = geminiText(role === 'user' && message.displayContent !== undefined
                    ? message.displayContent : message.content);
                  // Gemini CLI ignores slash commands, help requests and injected context the same way.
                  if (role === 'user' && /^\s*(?:[/?]|<session_context>|<hook_context>)/.test(text)) continue;
                  add(role, text, timeValue(message.timestamp));
                }
              }
            }
            if (!recognized || state.truncated) failures++;
            if (project !== null) {
              for (const [project, group] of groups) {
                const displayProject = redactSensitiveText(project);
                const title = group.title || `${labels[candidate.source]} 대화`;
                const sources: ConversationSource[] = [...group.buckets.entries()]
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([date, bucket]) => ({
                    source: candidate.source,
                    project: displayProject,
                    title,
                    date,
                    text: packed(bucket.messages),
                    messageCount: bucket.messages.length,
                    truncated: state.truncated || bucket.truncated,
                  }));
                const id = randomBytes(16).toString('hex');
                const item: ConversationItem = {
                  id,
                  source: candidate.source,
                  project: displayProject,
                  title,
                  dates: sources.map((item) => item.date),
                  messageCount: sources.reduce(
                    (sum, item) => sum + item.messageCount,
                    0,
                  ),
                  characters: sources.reduce(
                    (sum, item) => sum + item.text.length,
                    0,
                  ),
                  truncated: sources.some((item) => item.truncated),
                };
                next.set(id, { item, sources });
              }
            }
          }
        } catch {
          failures++;
        } finally {
          bytes += state.bytes;
        }
        if (stopReason) break;
      }
      if (stopReason === 'bytes')
        warnings.push(
          `대화 읽기 용량 한도(${formatByteLimit(maxTotalBytes)})에 도달해 남은 기록 ${unreadAfterStop}개를 확인하지 못했어요.`,
        );
      else if (stopReason === 'time')
        warnings.push(
          `대화 읽기 시간 한도(${Math.max(1, Math.round(readTimeoutMs / 1000))}초)에 도달해 남은 기록 ${unreadAfterStop}개를 확인하지 못했어요.`,
        );
      if (listLimited)
        warnings.push('대화 목록 한도로 최대 200개만 표시해요. 일부 작업 폴더의 대화가 빠질 수 있습니다.');
      if (failures)
        warnings.push(
          `일부 형식·줄·크기 또는 접근 문제로 기록 ${failures}개를 전체 확인하지 못했어요. 읽을 수 있는 내용만 표시합니다.`,
        );
      index = next;
      indexRange = rangeKey(range);
      indexTime = now();
      return {
        conversations: [...next.values()].map((value) => value.item),
        warnings: [...new Set(warnings)],
      };
    } finally {
      listing = false;
    }
  }

  function preview({ ids, ...range }: UncheckedRange & { ids?: unknown }) {
    validateRange(range.start, range.end);
    requireValue(
      indexRange === rangeKey(range) && now() - indexTime < ttl,
      '대화 목록을 다시 불러온 뒤 미리보기를 확인해주세요.',
    );
    requireValue(
      Array.isArray(ids) &&
        ids.length > 0 &&
        ids.length <= MAX_CONVERSATIONS &&
        new Set(ids).size === ids.length &&
        ids.every((id: unknown): id is string => opaqueId(id) && index.has(id)),
      `가져올 대화를 1~${MAX_CONVERSATIONS}개 선택해주세요. 목록에서 선택한 대화만 사용할 수 있어요.`,
    );
    const sources = ids.flatMap((id) => index.get(id)!.sources);
    const characters = sources.reduce((sum, item) => sum + item.text.length, 0);
    const previewId = randomBytes(16).toString('hex');
    for (const [id, value] of snapshots)
      if (value.expires <= now()) clearSnapshot(id);
    // The map is not empty while its size is at least 10.
    while (snapshots.size >= 10) clearSnapshot(snapshots.keys().next().value as string);
    const timer = setTimeout(() => snapshots.delete(previewId), ttl);
    timer.unref();
    snapshots.set(previewId, {
      sources: structuredClone(sources),
      range: rangeKey(range),
      expires: now() + ttl,
      timer,
    });
    return { previewId, sources: structuredClone(sources), characters };
  }
  function getSources(id: unknown, range: UncheckedRange): ConversationSource[] {
    validateRange(range.start, range.end);
    const value = opaqueId(id) ? snapshots.get(id) : null;
    // A stored snapshot means `id` passed opaqueId.
    if (value && value.expires <= now()) clearSnapshot(id as string);
    requireValue(
      value && value.expires > now() && value.range === rangeKey(range),
      '대화 미리보기를 다시 확인한 뒤 AI 초안을 만들어주세요.',
    );
    return structuredClone(value.sources);
  }
  return { list, preview, getSources };
}
