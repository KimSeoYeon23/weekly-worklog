import type {
  Range,
  Commit,
  Entry,
  RichText,
  MarkdownBlock,
  Repository,
  NotionPage,
  Bootstrap,
  GeneratedDraft,
  GeneratedSummary,
  ConversationProvider,
  ConversationItem,
  ConversationSource,
  ConversationIndex,
  ConversationPreview,
  Collection,
  CollectionDiagnostic,
  Publication,
  PublicationTask,
  PublicationPreview,
  ResumePreview,
} from '@weekly-worklog/shared/types';

export type {
  Range,
  Commit,
  Entry,
  RichText,
  MarkdownBlock,
  Repository,
  NotionPage,
  Bootstrap,
  GeneratedDraft,
  GeneratedSummary,
  ConversationProvider,
  ConversationItem,
  ConversationSource,
  ConversationIndex,
  ConversationPreview,
  Collection,
  CollectionDiagnostic,
  Publication,
  PublicationTask,
  PublicationPreview,
  ResumePreview,
};
export interface Draft {
  selected: string[];
  commits: Commit[];
  notes: Record<string, string>;
  entries: Entry[];
  edited: boolean;
}
export interface WeeklySummary {
  markdown: string;
  sourceEntries: Entry[];
}
export interface ResumeSummary {
  markdown: string;
  since: string;
  weeks: number;
}
export type View = 'preview' | 'markdown';
export interface BridgeConfig {
  url: string;
  token: string;
  openaiApiKey: string;
  openaiModel: string;
  notionToken: string;
  notionParentId: string;
  notionResumeParentId: string;
}
export interface Model extends Range, Draft {
  repositories: Repository[];
  repositoryWarnings: string[];
  serverReady: boolean;
  serverStatus: string;
  demoMode: boolean;
  bridgeConnected: boolean;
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
    | 'previewConversations'
    | 'previewResume'
    | 'resume'
    | 'resumeNotion';
  conversations: ConversationItem[];
  conversationIds: string[];
  conversationPreview: ConversationPreview | null;
  conversationWarnings: string[];
  conversationStatus: string;
  conversationQuery: string;
  summary: WeeklySummary | null;
  resume: ResumeSummary | null;
  // Server-held Notion records for the next resume request; kept in memory only.
  resumePreview: ResumePreview | null;
  resumeMonths: number;
  // 'record name = resume name' lines the user keeps in this browser.
  resumeNames: string;
  // The Notion page made from the current resume summary; kept in memory only.
  resumePage: NotionPage | null;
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
