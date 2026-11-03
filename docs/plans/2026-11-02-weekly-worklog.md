# Weekly Worklog Implementation Plan

> Historical implementation plan (2026-11-02). Scope and constraints describe this stage of development. See the [README](../../README.md) for current behavior and setup.

**Goal:** Collect local Git activity and dated notes, edit a weekly draft, and explicitly append it to the existing Notion work log.

**Architecture:** A loopback-only Node.js server serves a buildless frontend and same-origin APIs. Git is read-only; Notion credentials stay on the server. Existing work log pages and date headings are preserved.

**Tech Stack:** Node.js 22 built-ins, semantic HTML, CSS, browser JavaScript, Notion REST API 2026-03-11. No third-party dependencies.

## Scope and acceptance

- Create only `weekly-worklog/`; leave existing repositories unchanged.
- Swiss visual direction: white / neutral gray, Klein blue #002FA7, sans typography, thin grid rules. Large dates connect each draft to its source day.
- Show real repository inventory, selection/search, a Monday–Friday default range, dated notes, commit loading, editable preview / Markdown, copy and download.
- Read commits from local branches and existing remote refs without fetching or mutating Git. Filter by each repository's configured author email; explain missing configuration and failed reads.
- Generate factual commit-based bullets and include supplied notes. Do not infer tests, deployment, or issue causes; no LLM is required for this initial version.
- Persist drafts locally in the browser with visible storage status; changing dates restores that period's draft. Warn before regenerating edited content.
- Notion connection is optional for local drafting. Find an existing exact-week page under the configured parent, verify date headings, and append a tool-owned toggle after each matching heading only on an explicit publish click.
- Reject missing/ambiguous pages/headings. Do not create pages or headings or replace existing content. Deduplicate identical date/content imports, serialize writes, preserve partial success, and reconcile uncertain requests by reading before retrying.
- Security: loopback binding; exact Host and Origin checks; HttpOnly SameSite session cookie; JSON/size/schema validation; repository allowlist and canonical paths; shell-free Git; fixed Notion origin; redacted errors; CSP; text-only rendering of untrusted content.
- Acceptance: real temporary Git repository tests; date/draft/Markdown tests; Notion pagination, ancestry, duplicate, partial failure and negative tests using an injected fetch; HTTP auth/CSRF/path validation tests; rendered desktop/mobile and draft interactions.
- Exclusions: cloud hosting, scheduled runs, AI conversation ingestion, AI inference, user accounts, automatic external publication during development.

## Task 1: Core and Git

Files: `test/core.test.mjs`, `test/git.test.mjs`, `public/core.mjs`, `lib/git.mjs`.
Write failing tests, run `npm test`, implement date validation, generation, Markdown conversion and repository collection, then rerun the same tests.

## Task 2: Notion and HTTP boundaries

Files: `test/notion.test.mjs`, `test/server.test.mjs`, `lib/notion.mjs`, `server.mjs`.
Write failing tests for read/write boundaries and idempotent append, implement the minimum service, run `npm test`. Test against simulated Notion responses without writing to Notion.

## Task 3: Frontend

Files: `public/index.html`, `public/style.css`, `public/app.mjs`.
Implement the acceptance flow and honest loading/empty/error/unconfigured states. Render external strings with DOM text APIs. Inspect at desktop and mobile widths, exercise real local collection and notes/edit/reload/export without publishing.

## Task 4: Verification and handoff

Files: `README.md`, `.env.example`, `package.json`.
Document exact run/config/test commands and limits. Run `npm test`, `npm run check`; review the final scope and new files. Report the unverified live Notion write separately.
