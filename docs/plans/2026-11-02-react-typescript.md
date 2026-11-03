# React and TypeScript Migration Implementation Plan

> Historical implementation plan (2026-11-02). Scope and constraints describe this stage of development. See the [README](../../README.md) for current behavior and setup.

**Goal:** Replace imperative browser JavaScript with a strictly typed React frontend while preserving existing behavior, layout and saved drafts.

**Architecture:** React controls inputs, draft state, preview, dialogs and async actions. Keep the shared JavaScript core and backend unchanged except for serving the compiled frontend and exporting startup for development. esbuild compiles TSX and existing CSS; TypeScript checks frontend types. Keep one localhost origin and existing CSP/session/Origin protections.

**Tech Stack:** React 19.3.1, React DOM 19.3.1, TypeScript 7.0.2, esbuild 0.28.2; official npm metadata verified before install. Playwright 1.64.1 for browser regression tests. Install with lifecycle scripts disabled and retain the lockfile.

## Acceptance and exclusions

- Preserve every existing control, label, CSS class, repository/period limit, date default and KST handling.
- Preserve notes, commit evidence, Markdown editing, empty previews, regeneration confirmation, keyboard tabs, copy/download, Notion setup/check/publish, partial-success/error messages and busy-state locking.
- Keep `weekly-worklog:v1:<start>:<end>` data shape, validation and storage-failure memory fallback. Do not overwrite unreadable saved records during initialization.
- Keep Git and Notion logic and all existing unit/security tests. Serve only explicit static asset paths; no CORS/CSP exceptions or token exposure.
- Add strict frontend types and runtime validation for browser storage/API boundaries. No `any` or unsafe HTML rendering.
- Verify unchanged behavior with browser tests against the original frontend before replacing it, then run the same tests on React, desktop and mobile. Simulate Notion responses; do not write actual Notion content.
- Changes stay inside `weekly-worklog/`. No redesign, AI summarization, routing/state libraries or backend language migration.

## Steps

1. Add pinned dependencies, lockfile and browser regression tests. Run tests against the original frontend with `playwright test`; fix only test assumptions before migration.
2. Add TS configuration, type declarations for existing core, typed state/storage/API boundaries, and React components for sources, drafts and dialogs.
3. Replace the HTML body with the React root, retire `public/app.mjs`, and add esbuild build/watch scripts. Update fixed server asset routing and startup export.
4. Run `npm run check`, `npm run build`, `npm test`, `npm run test:ui`, `npm audit`. Review source behavior and all touched integration paths; update README commands and verification limits.
