import {
  requireValue, validateRange, MAX_CONVERSATION_SOURCES,
} from '@weekly-worklog/shared';
import type {
  Bootstrap,
  BridgeConfig,
  Collection,
  CollectionDiagnostic,
  Commit,
  Draft,
  Entry,
  GeneratedDraft,
  GeneratedSummary,
  WeeklySummary,
  ResumeSummary,
  ResumePreview,
  NotionPage,
  Publication,
  PublicationPreview,
  Range,
  Repository,
  ConversationItem,
  ConversationSource,
  ConversationIndex,
  ConversationPreview,
} from './types';

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');
const commit = (value: unknown): value is Commit =>
  record(value) &&
  typeof value.date === 'string' &&
  typeof value.repository === 'string' &&
  typeof value.subject === 'string' &&
  typeof value.hash === 'string' &&
  /^[a-f0-9]{40,64}$/.test(value.hash);
const entry = (value: unknown): value is Entry =>
  record(value) &&
  typeof value.date === 'string' &&
  typeof value.markdown === 'string' &&
  value.markdown.length <= 12000;
const repository = (value: unknown): value is Repository =>
  record(value) &&
  typeof value.id === 'string' &&
  typeof value.name === 'string';
const notes = (value: unknown): value is Record<string, string> =>
  record(value) &&
  Object.values(value).every(
    (note) => typeof note === 'string' && note.length <= 12000,
  );

const count = (value: unknown): value is number | null =>
  value === null ||
  (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
function diagnostic(value: unknown): value is CollectionDiagnostic {
  if (
    !record(value) ||
    typeof value.repository !== 'string' ||
    !value.repository ||
    value.repository.length > 1024 ||
    !count(value.totalInPeriod) ||
    !count(value.collected)
  )
    return false;
  const latest = value.latestCommitDate;
  if (
    latest !== null &&
    (typeof latest !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(latest) ||
      !Number.isFinite(Date.parse(`${latest}T12:00:00Z`)) ||
      !new Date(`${latest}T12:00:00Z`).toISOString().startsWith(latest))
  )
    return false;
  const total = value.totalInPeriod;
  const collected = value.collected;
  if (total !== null && collected !== null && collected > total) return false;
  if (value.status === 'period-empty') return total === 0 && collected === 0;
  if (latest !== null) return false;
  if (value.status === 'ok')
    return total !== null && collected !== null && collected > 0;
  if (value.status === 'author-empty')
    return total !== null && total > 0 && collected === 0;
  if (value.status === 'missing-author')
    return total !== null && collected === null;
  return (
    (value.status === 'limit' || value.status === 'error') && collected === null
  );
}

export function parseDraft(raw: string, range: Range): Draft {
  requireValue(raw.length <= 1000000, '저장된 기록이 너무 커요.');
  const value: unknown = JSON.parse(raw);
  const dates = validateRange(range.start, range.end);
  requireValue(record(value), '저장된 기록 형식을 확인해주세요.');
  requireValue(strings(value.selected), '저장소 목록을 확인해주세요.');
  requireValue(
    Array.isArray(value.entries) &&
      value.entries.every(entry) &&
      value.entries.every((item) => dates.includes(item.date)) &&
      new Set(value.entries.map((item) => item.date)).size ===
        value.entries.length,
    '저장된 초안을 확인해주세요.',
  );
  requireValue(
    notes(value.notes) &&
      Object.keys(value.notes).every((date) => dates.includes(date)),
    '저장된 메모를 확인해주세요.',
  );
  requireValue(
    Array.isArray(value.commits) &&
      value.commits.length <= 10000 &&
      value.commits.every(commit) &&
      value.commits.every((item) => dates.includes(item.date)),
    '저장된 커밋을 확인해주세요.',
  );
  return {
    selected: value.selected,
    entries: value.entries,
    notes: value.notes,
    commits: value.commits,
    edited: Boolean(value.edited),
  };
}

export function parseBootstrap(value: unknown): Bootstrap {
  requireValue(
    record(value) &&
      Array.isArray(value.repositories) &&
      value.repositories.every(repository) &&
      strings(value.repositoryWarnings) &&
      typeof value.rootLabel === 'string' &&
      typeof value.notionConfigured === 'boolean' &&
      typeof value.aiConfigured === 'boolean',
    '서버의 저장소 목록을 확인하지 못했어요.',
  );
  return {
    repositories: value.repositories,
    repositoryWarnings: value.repositoryWarnings,
    rootLabel: value.rootLabel,
    notionConfigured: value.notionConfigured,
    aiConfigured: value.aiConfigured,
  };
}

export function parseCollection(value: unknown, range: Range): Collection {
  const dates = validateRange(range.start, range.end);
  requireValue(
    record(value) &&
      Array.isArray(value.commits) &&
      value.commits.length <= 10000 &&
      value.commits.every(commit) &&
      value.commits.every((item) => dates.includes(item.date)) &&
      strings(value.warnings) &&
      Array.isArray(value.diagnostics) &&
      value.diagnostics.length > 0 &&
      value.diagnostics.length <= 20 &&
      value.diagnostics.every(diagnostic) &&
      new Set(value.diagnostics.map((item) => item.repository)).size ===
        value.diagnostics.length,
    '서버의 커밋 응답을 확인하지 못했어요.',
  );
  return {
    commits: value.commits,
    warnings: value.warnings,
    diagnostics: value.diagnostics,
  };
}

export function parseGeneratedDraft(
  value: unknown,
  range: Range,
): GeneratedDraft {
  const dates = validateRange(range.start, range.end);
  requireValue(
    record(value) &&
      Array.isArray(value.entries) &&
      value.entries.length > 0 &&
      value.entries.length <= 7 &&
      value.entries.every(entry) &&
      value.entries.every(
        (item) => dates.includes(item.date) && item.markdown.trim(),
      ) &&
      new Set(value.entries.map((item) => item.date)).size ===
        value.entries.length &&
      typeof value.taskCount === 'number' &&
      Number.isInteger(value.taskCount) &&
      value.taskCount >= value.entries.length &&
      value.taskCount <= 40 &&
      typeof value.model === 'string' &&
      /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99}$/.test(value.model),
    'AI 초안 응답을 확인하지 못했어요. 기존 초안은 유지됩니다.',
  );
  return {
    entries: value.entries,
    taskCount: value.taskCount,
    model: value.model,
  };
}

export function parsePage(value: unknown): NotionPage {
  requireValue(
    record(value) &&
      typeof value.id === 'string' &&
      /^[a-f0-9]{32}$/.test(value.id) &&
      typeof value.title === 'string' &&
      value.url === `https://www.notion.so/${value.id}`,
    '노션 페이지 응답을 확인하지 못했어요.',
  );
  return {
    id: value.id,
    title: value.title,
    url: `https://www.notion.so/${value.id}`,
  };
}

const projectPath = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 1024 &&
  !/[\x00-\x1f\x7f]/.test(value) &&
  (value === '.' ||
    value.split('/').every((part) => part && part !== '.' && part !== '..'));
const positiveInteger = (value: unknown, max: number): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value > 0 &&
  value <= max;
const appReference = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const conversationFields = (value: Record<string, unknown>) =>
  (value.source === 'codex' || value.source === 'kiro' || value.source === 'claude' || value.source === 'gemini' || value.source === 'antigravity') &&
  projectPath(value.project) &&
  typeof value.title === 'string' &&
  value.title.trim().length > 0 &&
  value.title.length <= 80 &&
  !/[\x00-\x1f\x7f]/.test(value.title) &&
  positiveInteger(value.messageCount, Number.MAX_SAFE_INTEGER) &&
  typeof value.truncated === 'boolean';
function conversationItem(value: unknown): value is ConversationItem {
  return (
    record(value) &&
    conversationFields(value) &&
    appReference(value.id) &&
    strings(value.dates) &&
    value.dates.length > 0 &&
    value.dates.length <= 7 &&
    new Set(value.dates).size === value.dates.length &&
    positiveInteger(value.characters, Number.MAX_SAFE_INTEGER)
  );
}
function conversationSource(value: unknown): value is ConversationSource {
  return (
    record(value) &&
    conversationFields(value) &&
    typeof value.date === 'string' &&
    typeof value.text === 'string' &&
    value.text.trim().length > 0
  );
}
export function parseConversations(
  value: unknown,
  range: Range,
): ConversationIndex {
  const dates = validateRange(range.start, range.end);
  requireValue(
    record(value) &&
      Array.isArray(value.conversations) &&
      value.conversations.length <= 200 &&
      value.conversations.every(conversationItem) &&
      value.conversations.every((item) =>
        item.dates.every((date) => dates.includes(date)),
      ) &&
      new Set(value.conversations.map((item) => item.id)).size ===
        value.conversations.length &&
      strings(value.warnings) &&
      value.warnings.length <= 50 &&
      value.warnings.every((message) => message.length <= 300),
    '대화 목록 응답을 확인하지 못했어요. 다시 불러와주세요.',
  );
  return { conversations: value.conversations, warnings: value.warnings };
}
export function parseConversationPreview(
  value: unknown,
  range: Range,
): ConversationPreview {
  const dates = validateRange(range.start, range.end);
  requireValue(
    record(value) &&
      appReference(value.previewId) &&
      Array.isArray(value.sources) &&
      value.sources.length > 0 &&
      value.sources.length <= MAX_CONVERSATION_SOURCES &&
      value.sources.every(conversationSource) &&
      value.sources.every((item) => dates.includes(item.date)) &&
      positiveInteger(value.characters, Number.MAX_SAFE_INTEGER) &&
      value.sources.reduce((sum, item) => sum + item.text.length, 0) ===
        value.characters,
    '대화 미리보기 응답을 확인하지 못했어요. 다시 확인해주세요.',
  );
  return {
    previewId: value.previewId,
    sources: value.sources,
    characters: value.characters,
  };
}

export function parseGeneratedSummary(
  value: unknown,
  label = '주간 요약',
): GeneratedSummary {
  requireValue(
    record(value) &&
      typeof value.markdown === 'string' &&
      value.markdown.trim() &&
      value.markdown.length <= 12000 &&
      typeof value.model === 'string' &&
      /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99}$/.test(value.model),
    `${label} 응답을 확인하지 못했어요. 기존 요약은 유지됩니다.`,
  );
  return { markdown: value.markdown, model: value.model };
}

export const parseStoredResume = (raw: string): ResumeSummary => {
  requireValue(raw.length <= 20000, '저장된 이력서용 요약이 너무 커요.');
  const value: unknown = JSON.parse(raw);
  requireValue(
    record(value) &&
      typeof value.markdown === 'string' &&
      value.markdown.length <= 12000 &&
      typeof value.since === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(value.since) &&
      Number.isInteger(value.weeks) &&
      (value.weeks as number) > 0,
    '저장된 이력서용 요약을 확인해주세요.',
  );
  return { markdown: value.markdown, since: value.since, weeks: value.weeks as number };
};

export function parseStoredSummary(raw: string, range: Range): WeeklySummary {
  requireValue(raw.length <= 150000, '저장된 주간 요약이 너무 커요.');
  const value: unknown = JSON.parse(raw);
  const dates = validateRange(range.start, range.end);
  requireValue(
    record(value) &&
      typeof value.markdown === 'string' &&
      value.markdown.length <= 12000 &&
      Array.isArray(value.sourceEntries) &&
      value.sourceEntries.length > 0 &&
      value.sourceEntries.length <= 7 &&
      value.sourceEntries.every(entry) &&
      value.sourceEntries.every(
        (item) => dates.includes(item.date) && item.markdown.trim(),
      ) &&
      new Set(value.sourceEntries.map((item) => item.date)).size ===
        value.sourceEntries.length &&
      value.sourceEntries.reduce(
        (size, item) => size + item.markdown.length,
        0,
      ) <= 30000,
    '저장된 주간 요약을 확인해주세요.',
  );
  return { markdown: value.markdown, sourceEntries: value.sourceEntries };
}

export function summaryIsStale(
  summary: WeeklySummary,
  entries: Entry[],
): boolean {
  const current = entries.filter((item) => item.markdown.trim());
  return (
    summary.sourceEntries.length !== current.length ||
    summary.sourceEntries.some(
      (source) =>
        !current.some(
          (item) =>
            item.date === source.date && item.markdown === source.markdown,
        ),
    )
  );
}

export function parsePageResponse(value: unknown): NotionPage {
  requireValue(record(value), '노션 페이지 응답을 확인하지 못했어요.');
  return parsePage(value.page);
}

export function parseResumePage(value: unknown): { page: NotionPage; created: boolean } {
  requireValue(record(value) && typeof value.created === 'boolean', '노션 페이지 응답을 확인하지 못했어요.');
  return { page: parsePage(value.page), created: value.created };
}

export function parseNotionEntries(value: unknown, range: Range) {
  const dates = validateRange(range.start, range.end);
  requireValue(
    record(value) &&
      Array.isArray(value.entries) &&
      value.entries.length > 0 && value.entries.length <= 7 &&
      value.entries.every(entry) &&
      value.entries.every((item) => dates.includes(item.date) && item.markdown.trim()) &&
      new Set(value.entries.map((item) => item.date)).size === value.entries.length &&
      value.entries.reduce((size, item) => size + item.markdown.length, 0) <= 30000 &&
      strings(value.warnings) && value.warnings.length <= 40 &&
      value.warnings.every((warning) => warning.length <= 1000),
    '노션 기록 응답을 확인하지 못했어요. 기존 초안은 유지됩니다.',
  );
  return { page: parsePage(value.page), entries: value.entries, warnings: value.warnings };
}

export function parseResumePreview(value: unknown): ResumePreview {
  const day = (item: unknown): item is string => typeof item === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item);
  const range = (item: unknown): item is Range => {
    if (!record(item)) return false;
    try {
      validateRange(item.start, item.end);
      return true;
    } catch {
      return false;
    }
  };
  requireValue(
    record(value) && appReference(value.previewId) && day(value.since) && day(value.until) &&
      Array.isArray(value.weeks) && value.weeks.length > 0 && value.weeks.length <= 27 &&
      value.weeks.every((week) => range(week) && record(week) &&
        Number.isInteger(week.days) && (week.days as number) >= 1 && (week.days as number) <= 7 &&
        Number.isInteger(week.characters) && (week.characters as number) > 0) &&
      Array.isArray(value.emptyWeeks) && value.emptyWeeks.length <= 60 && value.emptyWeeks.every(range) &&
      Number.isInteger(value.characters) && (value.characters as number) <= 600000 &&
      strings(value.warnings) && value.warnings.length <= 40 &&
      value.warnings.every((warning) => warning.length <= 1000),
    '노션 기록 확인 결과를 읽지 못했어요. 노션 기록을 다시 확인해주세요.',
  );
  return {
    previewId: value.previewId, since: value.since, until: value.until,
    weeks: (value.weeks as ResumePreview['weeks']).map(({ start, end, days, characters }) => ({ start, end, days, characters })),
    emptyWeeks: (value.emptyWeeks as Range[]).map(({ start, end }) => ({ start, end })),
    characters: value.characters as number, warnings: value.warnings,
  };
}

export function parsePublicationPreview(value: unknown, range: Range): PublicationPreview {
  const dates = validateRange(range.start, range.end);
  const task = (item: unknown): item is PublicationPreview['existing'][number] =>
    record(item) && appReference(item.id) && entry(item) && dates.includes(item.date) &&
    item.markdown.trim().length > 0 && typeof item.title === 'string' && item.title.length <= 200;
  requireValue(record(value) && appReference(value.previewId) &&
    Array.isArray(value.existing) && value.existing.length <= 1000 && value.existing.every(task) &&
    new Set(value.existing.map(item => item.id)).size === value.existing.length &&
    value.existing.reduce((sum, item) => sum + item.markdown.length, 0) <= 30000,
    '노션 비교 결과를 확인하지 못했어요. 기존 기록을 다시 비교해주세요.');
  const existing = value.existing;
  requireValue(
    Array.isArray(value.items) && value.items.length > 0 && value.items.length <= 630 &&
    value.items.every(item => task(item) && record(item) &&
      ['new', 'changed', 'unchanged'].includes(String(item.status)) && strings(item.matches) &&
      item.matches.length <= existing.length && new Set(item.matches).size === item.matches.length &&
      item.matches.every(id => existing.some(old => old.id === id && old.date === item.date)) &&
      (item.status === 'new' ? item.matches.length === 0 : item.matches.length > 0)) &&
    new Set(value.items.map(item => item.id)).size === value.items.length &&
    value.items.reduce((sum, item) => sum + item.markdown.length, 0) <= 84000 &&
    strings(value.warnings) && value.warnings.length <= 40 && value.warnings.every(item => item.length <= 1000),
    '노션 비교 결과를 확인하지 못했어요. 기존 기록을 다시 비교해주세요.');
  return { previewId: value.previewId, page: parsePage(value.page), items: value.items, existing: value.existing, warnings: value.warnings };
}

export function parsePublication(value: unknown, range: Range): Publication {
  const dates = validateRange(range.start, range.end);
  requireValue(
    record(value) &&
      strings(value.published) &&
      strings(value.skipped) &&
      [...value.published, ...value.skipped].every((date) =>
        dates.includes(date),
      ) &&
      typeof value.complete === 'boolean',
    '노션 반영 결과를 확인하지 못했어요.',
  );
  requireValue(
    value.complete ||
      (typeof value.failed === 'string' &&
        dates.includes(value.failed) &&
        typeof value.error === 'string'),
    '노션 반영 결과를 확인하지 못했어요.',
  );
  return {
    page: parsePage(value.page),
    published: value.published,
    skipped: value.skipped,
    complete: value.complete,
    ...(!value.complete &&
    typeof value.failed === 'string' &&
    typeof value.error === 'string'
      ? { failed: value.failed, error: value.error }
      : {}),
  };
}

export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : '요청을 처리하지 못했어요.';

const bridgeUrlError =
  '로컬 브리지 주소는 http://127.0.0.1:포트 형식만 사용할 수 있어요.';

export const normalizeBridgeUrl = (raw: string): string => {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(bridgeUrlError);
  }
  const port = Number(parsed.port);
  requireValue(
    parsed.protocol === 'http:' &&
      ['127.0.0.1', 'localhost'].includes(parsed.hostname) &&
      parsed.port !== '' &&
      Number.isInteger(port) &&
      port >= 1024 &&
      port <= 65535 &&
      parsed.pathname === '/' &&
      parsed.search === '' &&
      parsed.hash === '' &&
      !parsed.username &&
      !parsed.password,
    bridgeUrlError,
  );
  return `${parsed.protocol}//${parsed.host}`;
};

const emptyBridgeConfig = (): BridgeConfig => ({
  url: '',
  token: '',
  openaiApiKey: '',
  openaiModel: '',
  notionToken: '',
  notionParentId: '',
  notionResumeParentId: '',
});

// Kept only in page memory so tokens and API keys are never persisted to browser storage.
let bridgeConfig: BridgeConfig = emptyBridgeConfig();

export const getBridgeConfig = (): BridgeConfig => ({ ...bridgeConfig });

export const setBridgeConfig = (next: BridgeConfig): BridgeConfig => {
  bridgeConfig = {
    url: normalizeBridgeUrl(next.url),
    token: next.token.trim(),
    openaiApiKey: next.openaiApiKey.trim(),
    openaiModel: next.openaiModel.trim(),
    notionToken: next.notionToken.trim(),
    notionParentId: next.notionParentId.trim(),
    notionResumeParentId: next.notionResumeParentId.trim(),
  };
  return getBridgeConfig();
};

export const clearBridgeConfig = (): void => {
  bridgeConfig = emptyBridgeConfig();
};

export async function api(path: string, body?: unknown): Promise<unknown> {
  const headers: Record<string, string> = {};
  if (bridgeConfig.url && bridgeConfig.token) {
    headers['X-Worklog-Bridge-Token'] = bridgeConfig.token;
  }
  if (bridgeConfig.openaiApiKey) {
    headers['X-Worklog-OpenAI-Key'] = bridgeConfig.openaiApiKey;
  }
  if (bridgeConfig.openaiModel) {
    headers['X-Worklog-OpenAI-Model'] = bridgeConfig.openaiModel;
  }
  if (bridgeConfig.notionToken) {
    headers['X-Worklog-Notion-Token'] = bridgeConfig.notionToken;
  }
  if (bridgeConfig.notionParentId) {
    headers['X-Worklog-Notion-Parent-Id'] = bridgeConfig.notionParentId;
  }
  if (bridgeConfig.notionResumeParentId) {
    headers['X-Worklog-Notion-Resume-Parent-Id'] = bridgeConfig.notionResumeParentId;
  }
  if (body) {
    headers['Content-Type'] = 'application/json';
  }
  let response: Response;
  try {
    response = await fetch(`${bridgeConfig.url}${path}`, {
      credentials: bridgeConfig.url ? 'omit' : 'same-origin',
      signal: AbortSignal.timeout(['/api/generate', '/api/summarize', '/api/resume', '/api/resume/preview'].includes(path) ? 300000 : 180000),
      ...(Object.keys(headers).length ? { headers } : {}),
      ...(body
        ? {
            method: 'POST',
            body: JSON.stringify(body),
          }
        : {}),
    });
  } catch {
    throw new Error(
      bridgeConfig.url
        ? '로컬 브리지에 연결하지 못했어요. 터미널에서 브리지 서버가 실행 중인지, 주소와 토큰이 맞는지 확인해주세요.'
        : '서버 응답을 확인하지 못했어요. 서버가 실행 중인지 확인해주세요. 노션 반영 중이었다면 다시 시도할 때 중복 여부를 먼저 확인합니다.',
    );
  }
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      record(data) && typeof data.error === 'string'
        ? data.error
        : '요청을 처리하지 못했어요.',
    );
  return data;
}
