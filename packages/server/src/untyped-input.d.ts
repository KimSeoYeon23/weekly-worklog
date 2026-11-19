// Type-check only (Node never loads .d.ts files). Interface merging puts these overloads
// first, so parsed JSON and Array.isArray narrowing yield `unknown` instead of `any`.
// Untrusted values must then be checked or given an explicit type where they are used.
interface JSON {
  parse(text: string): unknown;
}
interface ArrayConstructor {
  isArray(arg: unknown): arg is unknown[];
}
