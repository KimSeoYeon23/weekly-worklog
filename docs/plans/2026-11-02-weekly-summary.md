# Weekly Summary Implementation Plan

> Historical implementation plan (2026-11-02). Scope and constraints describe this stage of development. See the [README](../../README.md) for current behavior and setup.

**Goal:** Turn the selected week's edited daily work-log drafts into one concise weekly summary, with source dates, editing and copying.

**Architecture:** Add an explicit summary action below the daily draft. Reuse the existing server-only Responses transport and generation lock. Validate daily drafts before sending and require structured summary items with valid source IDs. Store the summary separately from unchanged v1 daily drafts, along with its source snapshot so edits to the daily drafts show a stale warning.

**Tech stack:** Existing Node.js fetch, React, TypeScript, esbuild and Playwright. No dependencies or scheduler.

## Acceptance and scope

- Summarize current nonempty daily drafts, including user edits, across dates. Sections: main work, recorded results, issues/remaining work. Do not invent outcomes, test/deployment success, metrics or next-week plans. Empty sections say unrecorded.
- Only explicit clicks send the displayed daily draft text to OpenAI. Reuse OPENAI_API_KEY/MODEL, fixed API origin, store:false, timeout, sanitized errors, strict schema and shared concurrent-request lock. No Notion writes, scheduled runs, repository changes or background inference.
- Input: valid range, 1–7 unique in-range daily entries, each <=12,000 characters, <=30,000 combined. Fail before calling OpenAI on invalid input; never truncate silently.
- Output: exactly three arrays, <=6 items per array; each item has single-line summary text <=500 characters and 1–7 unique valid source IDs. Require some content and validate rendered Markdown bounds. Source references establish traceability, not proof that semantic summarization is perfect; UI asks user to review against daily records.
- Existing daily generation, v1 stored shape, copy/download and date-specific Notion publishing stay intact. Summary has a separate local-storage key per period, using the existing memory fallback and unload warning. Failed or cancelled regeneration preserves the previous summary. Period switches/reloads restore the right summary; corrupt saved summary does not destroy daily records.
- Freeze daily/summary editing, source/range changes and publishing while summarizing. Regeneration asks before replacing an existing summary. Show honest empty/missing-key/busy/error/stale states. Copy includes selected period via the generated heading.
- Keep existing Swiss layout, neutral surfaces, Klein blue accent, hairline rules and large date treatment. Add a separate step 03 summary panel and reuse the existing safe Markdown renderer. Verify desktop/mobile and keyboard-reachable controls.

## Steps

1. Add failing weekly-summary generator, input/output and HTTP security tests. Run `node --test test/weekly-summary.test.mjs` and observe missing implementation.
2. Add pure summary schema/input/render helpers; minimally extract the existing Responses request into a shared method inside createDraftGenerator. Wire authenticated `/api/summarize`. Keep old tests passing.
3. Add typed summary response/storage parsing, separate persistence and generation action. Add summary panel, busy locks and help/README guidance. Add parser and browser regression tests.
4. Run `npm run check`, `npm test`, `npm run test:ui` using isolated 4327. Inspect desktop/mobile screenshots; request read-only code review. Keep live 4317 development server running. Use only synthetic records for any live smoke check.

## Reference

- Official OpenAI structured outputs: https://developers.openai.com/api/docs/guides/structured-outputs (fetched via OpenAI Docs and Context7).

## Exclusions

Notion summary publication, scheduling, server-side archives, external conversation ingestion and automatic next-week planning.
