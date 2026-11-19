// Types for reading the OpenAI request bodies that tests capture from the server.
// They describe the expected shape for assertions; a missing field still fails the
// test at runtime as before.

// Read-only view of a JSON Schema node: every keyword the tests read is typed as present.
export interface Schema {
  type: string;
  properties: Record<string, Schema>;
  items: Schema;
  anyOf: Schema[];
  $defs: Record<string, Schema>;
  $ref: string;
  pattern: string;
  enum: string[];
  minItems: number;
  maxItems: number;
  minLength: number;
  maxLength: number;
  required: string[];
  additionalProperties: boolean;
}
export interface ProviderRequest {
  model: string;
  store: boolean;
  max_output_tokens: number;
  input: { role: string; content: string }[];
  text: { format: { type: string; name: string; strict: boolean; schema: Schema } };
}
// One source in the user message the server sends to the provider.
export interface SentSource {
  id: string;
  type: string;
  date: string;
  text: string;
  repository?: string;
  hash?: string;
  context?: string;
  line?: number;
  hint?: string | null;
  remaining?: boolean;
  source?: string;
  project?: string;
  title?: string;
  evidence: { id: string; text: string }[];
}
export interface SentInput {
  sources: SentSource[];
}
