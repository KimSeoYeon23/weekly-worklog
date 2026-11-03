# AI Work Unit Drafts Implementation Plan

> Historical implementation plan (2026-11-02). Scope and constraints describe this stage of development. See the [README](../../README.md) for current behavior and setup.

**Goal:** Use OpenAI to group selected commits and dated notes into work-unit drafts with issue, solution, verification and visible source references.

**Architecture:** Add one authenticated same-origin generation endpoint backed by the Responses API and strict JSON schema. The model proposes titles and partitions source IDs; the server renders factual body text from original sources, preventing generated test/deployment claims. Keep the local draft action and v1 persistence intact.

**Tech Stack:** Existing Node.js fetch, React, TypeScript and test tooling. No new dependencies. Default OpenAI model `gpt-5-mini` (documented Responses/Structured Outputs support); configure `OPENAI_API_KEY` and optionally `OPENAI_MODEL` on the server.

## Scope and acceptance

- Explicit AI button sends only selected commit date/repository/hash/subject and dated note text. No file contents, diffs, Git author emails, credentials, Notion content or automatic background requests.
- API key remains server-side; bootstrap exposes only a configured flag. Preserve Host/Origin/session/JSON-size checks and CSP. Use fixed HTTPS API origin, reject redirects, enforce timeout, and do not automatically retry paid calls.
- Validate input dates, duplicate commits, note bounds, source count and per-day rendering size before network calls. Cap 300 sources total, 60 sources per day, and 9,000 rendered source characters per day; reject excess rather than truncate.
- Model output contains tasks with date/title and issue/solution/verification source-ID lists. Every source must appear exactly once, on its original date. Commit sources may appear only under solution; verification must quote note sources. Reject missing/unknown/duplicate/cross-date IDs and unsupported output, including refusal/incomplete JSON.
- Render `이슈 → 해결 → 검증` with original source text and commit hash/repository or memo line references. Mark empty sections as unrecorded. Titles and semantic grouping remain AI suggestions requiring review.
- Limit output to 40 work units and 10 per day, validate existing daily Markdown bounds before replacement, and keep old drafts on all failures/cancellation. Block concurrent generation and lock notes/editors during generation.
- Add key configuration guidance and honest missing-key/busy/failure states. Keep the existing local generator functional without a key and preserve all v1 stored drafts.
- Unit/mock-transport tests cover API format, input/output validation, coverage, evidence-only verification, concurrency, sanitized errors and missing credentials. HTTP negative tests ensure no unauthenticated/cross-origin external calls. Browser tests cover generation, persistence, locks, failure/cancel and missing-key states.
- Use synthetic records for development tests without writing to Notion. Verify live OpenAI response quality separately from mock-transport checks.
- Exclusions: streaming, provider selection, server-side history, Notion update/history and live Notion writes.

## Implementation steps

1. Write failing generator and endpoint tests.
2. Implement `lib/ai-draft.mjs`, wire server configuration/endpoint and update `.env.example`.
3. Add typed response parsing, generation state/action, source-panel button/setup text and busy locks. Update help, README and fixtures.
4. Run `npm run check`, `npm test`, `npm run test:ui`; inspect desktop/mobile and preserve live development server on 4317 while tests use 4327.

## Official references

- https://developers.openai.com/api/docs/guides/structured-outputs
- https://developers.openai.com/api/docs/models/gpt-5-mini
