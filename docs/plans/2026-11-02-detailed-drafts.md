# Detailed Daily Drafts

> Historical implementation plan (2026-11-02). Scope and constraints describe this stage of development. See the [README](../../README.md) for current behavior and setup.

The current default action copies only commit subjects. A single commit can contain many changes across several files, so the resulting draft omits the actual work.

## Scope and acceptance

- Make the explicitly labelled AI draft action primary when configured; retain an explicitly labelled original-text action and all saved v1 drafts.
- On that action only, revalidate selected commit hashes against discovered repositories, author and range. Read commit bodies, changed-file statistics and bounded patches from committed objects; never read uncommitted files, run textconv/external diff, fetch or mutate Git.
- Analyze <=40 commits, <=20 selected source files per commit, <=6,000 sanitized context characters per commit and <=60,000 total. Clearly mark clipped/excluded data. Do not trust client-provided bodies/diffs. Exclude sensitive/generated paths and non-source file types. Remove credential-like lines, PEM blocks and emails before returning any context to the model. This is defense in depth, not a guarantee that arbitrary source code is free of secrets; disclose code transfer before the button.
- Reuse server-only OpenAI transport, source IDs and shared paid-request lock. Add 1–6 concise Korean work-detail statements per task when commit context exists, each citing valid solution sources in that task. Preserve complete original-source coverage, date isolation, note classification and note-only verification. Never claim executed tests/deployment from code alone. Validate text/IDs and rendered Markdown bounds.
- Display model-written change descriptions with commit source references and the original evidence. Preserve existing drafts on failure/cancel; keep weekly summaries working from the richer daily drafts.
- Negative tests cover non-inventory paths, forged/unselected/other-author/out-of-range hashes, payload spoofing, sensitive paths/lines, binary/generated files, truncation, command execution, invalid model citations and concurrency. Use only synthetic repositories for external smoke tests; real private patches stay local during development.
- Verify all repository scripts and rendered desktop/mobile. Leave development server 4317 running and test on 4327.

## Files

`lib/git.mjs`, `lib/ai-draft.mjs`, `server.mjs`, `SourcePanel.tsx`, scoped CSS, README/help, corresponding Git/API/unit/browser fixtures.

## Steps

1. Add failing synthetic Git context and detailed model-output tests; reproduce missing context.
2. Implement bounded authoritative context collection and structured work descriptions.
3. Update primary/raw actions and honest data-transfer copy. Update fixtures/docs.
4. Run npm test, npm run check and npm run test:ui; review security boundaries and screenshots. No dependency changes or scheduler.

This extends the previous title-only AI input policy; current behavior is documented in README. It does not change Notion publication behavior or add server-side archives.
