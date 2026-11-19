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
