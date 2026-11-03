# Claude Code conversation import

> Historical implementation plan (2026-11-03). Scope and constraints describe this stage of development. See the [README](../../README.md) for current behavior and setup.

**Goal:** Add local Claude Code conversations to the existing selection, frozen preview and daily draft flow.

**Scope:** Read main-session JSONL files directly beneath project directories in `~/.claude/projects` or `CLAUDE_CONFIG_DIR/projects`. Match the recorded absolute working directory against the existing root/repository allowlist. Include human user text and completed assistant text; omit sidechains, metadata, tool traffic, reasoning, errors and incomplete replies. Reuse redaction, KST date filtering, bounded reads, opaque app references, preview TTL and AI evidence validation.

**Exclusions:** Claude API generation, Claude chat/desktop exports, new dependencies, transcript mutation, remote storage and automatic AI requests.

## Implementation and acceptance

1. Add isolated Claude fixtures to `test/conversations.test.mjs`. Reproduce missing Claude discovery. Cover visible text, string/array content, session identity, workspace changes, selected repositories, KST boundaries, subagent/symlink exclusions, sensitive text and provider-independent failure.
2. Add bounded discovery and parsing to `lib/conversations.mjs` using existing file checks and preview storage. Keep Codex/Kiro behavior intact.
3. Extend provider types and response allowlists in `src/types.ts`, `src/data.ts` and `lib/ai-draft.mjs`; display Claude Code correctly in selection, preview and generated references. Add parser, AI and protected HTTP fixture checks.
4. Add a browser flow for Claude selection, tool-name search, explicit preview, reference-only generation, failure preservation and no transcript persistence. Inspect desktop/mobile renders.
5. Update README, detailed usage and in-app help with the new supported local source. Run `npm run check`, `npm test` and `npm run test:ui`; review the diff. Verify real local discovery only with aggregate metadata; use synthetic content for generation tests.

Expected result: users can select Claude Code conversations alongside Codex and Kiro, review the exact sanitized excerpt and include it in an OpenAI-generated draft without adding an Anthropic key.
