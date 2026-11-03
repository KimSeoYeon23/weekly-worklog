# Notion past-week summary implementation plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Import the selected week's existing Notion work log for review and reuse the existing weekly summary flow.

**Architecture:** Read the uniquely matched week beneath the configured Notion parent. Convert dated text blocks into bounded daily entries; import only after validation and confirmation when replacing an existing draft. Keep the existing draft and summary storage formats and existing summary API.

**Tech Stack:** Node built-ins, Notion REST API, React, TypeScript, existing esbuild and Playwright.

## Acceptance and exclusions

- Previous-week navigation already selects the period. Add `노션 기록 불러오기` beside the summary controls, enabled when Notion is configured even without an AI key or local draft.
- Fetching performs no Notion writes or OpenAI requests. Display imported entries before the existing explicit summary action.
- Preserve nested work text, empty dates, source order and recorded verification limits. Omit application record markers. Redact potentially sensitive text with the existing helper and show a warning when changed.
- Fail closed on duplicate/missing date headings, unsupported blocks, inaccessible children, excessive depth/count/text and invalid responses. Preserve the previous draft and summary on error or cancellation.
- Keep commits, notes and selected repositories unchanged. Keep the existing summary's source snapshot so imported or edited entries correctly mark it stale.
- Do not publish imported notes back to Notion or alter historical records. Do not add scheduling, dependencies or a second summarizer.

## Task 1: Read bounded Notion entries

Files: `lib/notion.mjs`, `test/notion.test.mjs`.

1. Add failing fixtures for historical nested lists and old/new application toggles, pagination, marker removal, redaction, missing/duplicate dates, unsupported/inaccessible children and limits.
2. Run `node --test test/notion.test.mjs` and confirm the new cases fail.
3. Add `readWeek`, reusing `findWeek`, `list`, canonical IDs, `markdownBlocks` and redaction. Return `{page, entries, warnings}`.
4. Run the focused tests.

## Task 2: Protect and parse the import boundary

Files: `server.mjs`, `src/data.ts`, `test/server.test.mjs`, `test/frontend-data.test.mjs`.

1. Add failing HTTP and typed-parser checks for session/origin/range, response size, duplicate dates, source URLs and failures without leaked upstream data.
2. Add GET `/api/notion/entries` under existing session/host/origin protection, with a fixture fetch option matching the existing OpenAI injection pattern.
3. Parse page, entries and warnings; enforce the existing summary input and editor bounds before modifying state.
4. Run focused tests and `npm run check`.

## Task 3: Review, summarize and persist

Files: `src/useWorklog.ts`, `src/types.ts`, `src/components/WeeklySummaryPanel.tsx`, `src/components/Dialogs.tsx`, `e2e/worklog.spec.ts`, `README.md`.

1. Add failing browser checks for previous-week import, review before paid summarization, cancel/error preservation, busy controls, persistence and mobile layout.
2. Add the existing-style secondary import button, busy state and confirmed draft replacement. Reuse summary generation and storage unchanged.
3. Explain the source, redaction, text-only support and review step in help/docs.
4. Run `npm run check`, `npm test`, `npm run test:ui`; inspect desktop/mobile renders.
5. Verify real last-week import and one summary in the local app; do not write to Notion.

## Workspace

This project has no Git repository; worktrees and commits do not apply. Execute sequentially in the existing workspace without waiting for additional permission for this authorized feature.
