# Nested Repository Discovery and Collection Diagnostics Implementation Plan

> Historical implementation plan (2026-11-02). Scope and constraints describe this stage of development. See the [README](../../README.md) for current behavior and setup.

**Goal:** Discover nested Git repositories and show why a selected repository contributes zero commits.

**Architecture:** Extend the existing read-only Git inventory to three folder levels while retaining relative IDs for existing top-level repositories. Return repository-level diagnostics with period counts and configured-author matches; display these beneath collection status. Keep diagnostics out of persisted v1 drafts.

**Tech Stack:** Existing Node.js built-ins, Git CLI, React and TypeScript. No new dependencies.

## Scope and acceptance

- Find parent and nested repositories, including `my-project/web` and `my-project/api`. Support `.git` directories and worktree marker files. Skip hidden directories, dependency/build output directories and symbolic links. Document the three-level limit.
- Maintain server-side inventory allowlisting and canonical-path containment. Reject traversal, symlink escapes, duplicate selection and non-inventory paths. Preserve existing top-level IDs and v1 drafts.
- For each selected repository, report total non-merge commits in the KST period, collected author-matching commits, status, and most recent non-merge commit date when the period is empty. Missing configuration, limit and read errors must not masquerade as a verified zero.
- Keep the existing local/remote-ref scope and 500 matching-commit limit. Do not fetch, modify Git config, commit files, or expose author emails in responses/logs.
- Filter configured-author email consistently with the existing case-insensitive exact comparison. Keep per-repository results atomic on parse failures.
- Update API types/validation, state reset branches, UI, fixtures, unit tests, browser tests and README together. Display counts and reasons on desktop/mobile; clear diagnostics when sources or dates change.
- Test real temporary nested repositories, copied `.git` marker files, exclusions, filtering, empty history, missing author, read errors and limits. Test malformed diagnostics and browser display.
- Verify workspace discovery and HTTP collection without publishing to Notion. Run browser tests on a separate port from the development server.
- Exclusions: AI summarization, custom author selection, Notion update/history features and durable server-side draft storage.

## Steps

1. Add failing nested discovery and diagnostics tests, reproduce the current omission.
2. Extend `lib/git.mjs` and verify real Git fixtures.
3. Update `src/types.ts`, `src/data.ts`, `src/useWorklog.ts`, `SourcePanel.tsx`, scoped CSS, and browser fixtures/tests.
4. Run repository scripts for type/syntax, build, unit and browser checks; inspect desktop/mobile captures and real API responses.
5. Update README and report remaining proposals: work-unit AI drafts; Notion history/diff/update; live Notion write verification.
