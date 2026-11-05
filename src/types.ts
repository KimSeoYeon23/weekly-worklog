export interface Range {
  start: string;
  end: string;
}
export interface Repository {
  id: string;
  name: string;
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
export interface Draft {
  selected: string[];
  commits: Commit[];
  notes: Record<string, string>;
  entries: Entry[];
  edited: boolean;
}
export interface NotionPage {
  id: string;
  title: string;
  url: string;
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
export interface WeeklySummary {
  markdown: string;
  sourceEntries: Entry[];
}
export type ConversationProvider = 'codex' | 'kiro' | 'claude';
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
export type View = 'preview' | 'markdown';
export interface Model extends Range, Draft {
  repositories: Repository[];
  repositoryWarnings: string[];
  serverReady: boolean;
  serverStatus: string;
  rootLabel: string;
  configured: boolean;
  aiConfigured: boolean;
  page: NotionPage | null;
  publicationPreview: PublicationPreview | null;
  publicationSelected: string[];
  busy:
    | ''
    | 'collect'
    | 'connect'
    | 'publish'
    | 'previewPublish'
    | 'generate'
    | 'summarize'
    | 'importNotion'
    | 'conversations'
    | 'previewConversations';
  conversations: ConversationItem[];
  conversationIds: string[];
  conversationPreview: ConversationPreview | null;
  conversationWarnings: string[];
  conversationStatus: string;
  conversationQuery: string;
  summary: WeeklySummary | null;
  tab: View;
  query: string;
  noteDate: string;
  saveStatus: string;
  message: string;
  messageError: boolean;
  collectionStatus: string;
  collectionDiagnostics: CollectionDiagnostic[];
  connectionMessage: string;
}
