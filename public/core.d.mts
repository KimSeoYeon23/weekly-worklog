import type {
  Range,
  Commit,
  Entry,
  RichText,
  MarkdownBlock,
} from '../src/types';
export const MAX_CONVERSATIONS: number;
export const MAX_CONVERSATION_SOURCES: number;
export const MAX_CONVERSATION_CHARACTERS: number;
export function shiftDate(date: string, days: number): string;
export function kstDate(value?: Date | string): string;
export function weekRange(now?: Date): Range;
export function requireValue(
  condition: unknown,
  message: string,
  status?: number,
): asserts condition;
export function validateRange(start: string, end: string): string[];
export function generateEntries(
  commits: Commit[],
  notes: Record<string, string>,
): Entry[];
export function toMarkdown(entries: Entry[]): string;
export function writeDraft(
  storage: Pick<Storage, 'setItem'> | undefined,
  cache: Map<string, string>,
  key: string,
  content: string,
): boolean;
export function readDraft(
  storage: Pick<Storage, 'getItem'> | undefined,
  cache: Map<string, string>,
  key: string,
): string | null;
export function richText(text: string): RichText[];
export function markdownBlocks(markdown: string): MarkdownBlock[];
