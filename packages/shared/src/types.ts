// Types shared by the browser UI and the server.
export interface Range {
  start: string;
  end: string;
}
export interface Commit {
  hash: string;
  date: string;
  repository: string;
  subject: string;
}
export interface Entry {
  date: string;
  markdown: string;
}
export interface RichText {
  type: 'text';
  text: { content: string };
}
export type MarkdownBlock =
  | { object: 'block'; type: 'paragraph'; paragraph: { rich_text: RichText[] } }
  | { object: 'block'; type: 'heading_3'; heading_3: { rich_text: RichText[] } }
  | {
      object: 'block';
      type: 'bulleted_list_item';
      bulleted_list_item: { rich_text: RichText[]; children?: MarkdownBlock[] };
    };
// HTTP API responses, read by the UI and returned by the server.
export interface Repository {
  id: string;
  name: string;
}
export interface NotionPage {
  id: string;
  title: string;
  url: string;
}
export interface Bootstrap {
  repositories: Repository[];
  repositoryWarnings: string[];
  rootLabel: string;
  notionConfigured: boolean;
  aiConfigured: boolean;
}
export interface GeneratedDraft {
  entries: Entry[];
  taskCount: number;
  model: string;
}
export interface GeneratedSummary {
  markdown: string;
  model: string;
}
export type ConversationProvider = 'codex' | 'kiro' | 'claude' | 'gemini' | 'antigravity';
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
export interface ConversationSource {
  source: ConversationProvider;
  project: string;
  title: string;
  date: string;
  text: string;
  messageCount: number;
  truncated: boolean;
}
export interface ConversationIndex {
  conversations: ConversationItem[];
  warnings: string[];
}
export interface ConversationPreview {
  previewId: string;
  sources: ConversationSource[];
  characters: number;
}
export interface Collection {
  commits: Commit[];
  warnings: string[];
  diagnostics: CollectionDiagnostic[];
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
export interface Publication {
  page: NotionPage;
  published: string[];
  skipped: string[];
  complete: boolean;
  failed?: string;
  error?: string;
}
export interface PublicationTask extends Entry {
  id: string;
  title: string;
}
export interface PublicationPreview {
  previewId: string;
  page: NotionPage;
  items: (PublicationTask & { status: 'new' | 'changed' | 'unchanged'; matches: string[] })[];
  existing: PublicationTask[];
  warnings: string[];
}
export interface ResumeWeek extends Range {
  days: number;
  characters: number;
}
export interface ResumePreview {
  previewId: string;
  since: string;
  until: string;
  weeks: ResumeWeek[];
  emptyWeeks: Range[];
  characters: number;
  warnings: string[];
}
