# Notion publication review

> Historical implementation plan (2026-11-04). See the [README](../../README.md) and [usage details](../usage-details.md) for current behavior and setup.

**Goal:** Review tasks against the current week's Notion records before adding selected work, preserving existing records and drafts.

**Scope:** Split daily Markdown at task headings; classify exact canonical matches as unchanged, shared titles or references as changed candidates, and other tasks as new. This is deterministic comparison, not semantic identity detection. New tasks are selected by default; changed candidates require an explicit selection and are added as a new version. Existing records are never replaced.

**Implementation:**
1. Add regression checks in `test/notion.test.mjs`: A already exists and A+B only adds B; imported records do not repeat; changed candidates are excluded until selected; no preview writes; stale/expired/forged previews fail; retries do not duplicate writes.
2. Reuse bounded Notion reading and existing append/duplicate handling in `lib/notion.mjs`. Freeze previews in bounded server memory; validate selected opaque task references and re-read existing content before writes. Cache results for a consumed preview. Add the protected preview route in `server.mjs`.
3. Add typed preview validation, transient state and a native review dialog. Keep saved drafts compatible; invalidate comparisons on draft/range changes. Show current and proposed text using safe text rendering and retain the existing design tokens.
4. Update read-only documentation and synthetic HTTP/browser fixtures. Verify with `npm run check`, `npm test`, `npm run test:ui` sequentially, and `git diff --check`.

**Acceptance:** Exact task A is excluded even when B shares its date. Only selected new/changed tasks reach Notion. No source records, drafts, weekly summaries or existing Notion blocks are removed. Changed external content requires a new review. Real Notion writes and paid AI requests are excluded from verification.
