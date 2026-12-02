use context7

# AGENTS.md

## Project

Weekly Worklog is a local web app that turns Git commits, dated notes and reviewed AI conversations into daily work logs and weekly summaries. It imports local Codex, Kiro CLI, Claude Code, Gemini CLI and Antigravity conversations, generates text through OpenAI, and reads or appends records through Notion.

- Read [README.md](README.md) for setup and current behavior, and [docs/usage-details.md](docs/usage-details.md) for limits.
- Follow [docs/notion-writing-style.md](docs/notion-writing-style.md) for generated work logs.
- Files in `docs/plans/` are historical implementation plans. Their old constraints and task instructions do not describe the current application.

## Structure

| Path | Responsibility |
| --- | --- |
| `packages/web/` | `@weekly-worklog/web`: React UI, state, storage and API response validation (`src/`), static HTML and CSS (`public/`), esbuild build (`scripts/build.ts`), Playwright tests (`e2e/`) |
| `packages/server/` | `@weekly-worklog/server`: loopback HTTP server (`src/main.ts`), Git and conversation readers, redaction, OpenAI generation and Notion integration, with tests in `test/` |
| `packages/shared/` | `@weekly-worklog/shared`: work-log logic and HTTP API types used by both the UI and the server |
| `scripts/` | Root development workflow (`dev.ts`) and the Stryker sandbox link script |

## Making changes

- Define the requested behavior and an observable acceptance check before editing. Change only what the task requires, and preserve existing uncommitted work.
- Read a file before editing it. Prefer focused patches; read the entire file before replacing it.
- Trace affected callers, types, validation, defaults, error paths, fixtures and documentation. Reuse existing helpers and patterns instead of adding dependencies or abstractions for small changes.
- Preserve saved daily drafts and weekly summaries. Keep storage compatibility, cancellation, failure preservation and partial-success handling unless the task explicitly changes them.
- Keep the existing UI layout and visual conventions. Use Korean for user-facing copy and work-log output, and English for `AGENTS.md` and `CLAUDE.md`. Keep `use context7` as their first line.
- Use Context7 for library, SDK, API, CLI and cloud-service documentation: resolve the library ID first, then query the relevant concept. Verify claims against current code, tests or official sources.
- Before adding or updating a dependency, verify its official package, version, maintenance, lifecycle scripts and vulnerabilities. Preserve the lockfile.
- This is a pnpm workspace. Add a dependency to the package that uses it (`pnpm --filter <package> add`), never to the root unless root scripts need it. The server package must not depend on React or the web package, and the web package must not depend on the server package; share code only through `@weekly-worklog/shared`.
- Node runs the server, shared, script and test files directly by type stripping; the project has no `.mjs` files. Use only erasable TypeScript (no enums, runtime namespaces or parameter properties), `import type` for type-only imports, and explicit `.ts` extensions in relative imports. Each package has separate tsconfig projects for its source and tests. Web tests may import `src/data.ts` and `src/types.ts` only.

## Data and security

- Keep API keys and Notion tokens on the server. Never log, commit or copy credentials, private conversation text, native session identifiers, personal paths or private Notion identifiers into documentation, fixtures or artifacts. Keep `.env.example` free of real values.
- Treat imported text, Git data and API responses as untrusted. Preserve server-side allowlists, canonical path checks, bounded reads, schema validation and safe text rendering.
- Preserve loopback binding, Host/Origin/session checks, CSP and fixed outbound API origins. Do not weaken protections to make a test pass.
- Git collection and conversation import are read-only. Do not fetch, check out branches, resume conversations or modify source records as part of collection.
- Conversation generation must use the reviewed, frozen server-side preview. Preserve expiry, redaction and exclusion of tools, reasoning, synthetic messages and subagent traffic. Do not persist raw conversations or preview references in browser storage.
- Work-log claims must follow the selected evidence. An assistant's completion claim or committed test code does not prove tests passed or a deployment succeeded. Omit unsupported sections and keep recorded failures and pending work visible.
- When changing AI output contracts, update the provider schema, prompt, normalization, runtime validation and synthetic response fixtures together. Keep issue sources coupled to their summaries and excerpt references, and solution sources coupled to work or pending descriptions. Preserve Korean generated prose, source coverage and date/classification checks; never guess missing evidence or add automatic paid retries.
- Preserve explicit user actions before paid AI requests or Notion writes, Notion duplicate detection, and existing content. Use synthetic fixtures in automated tests; do not send private records to external services without explicit authorization.
- Do not commit, push, change repository visibility or edit remote Notion records unless the user requests that action. Show the concrete changes before requesting approval when approval is needed.

## Commands and verification

Use Node.js 22.18 or newer (the first release that strips TypeScript types without a flag; `.nvmrc` pins the tested version) with pnpm, pinned by `packageManager` in the root `package.json` (run it through corepack), and the root scripts.

| Command | Purpose |
| --- | --- |
| `pnpm start` | Type-check, build and run on the configured port; default `4317` |
| `pnpm dev` | Watch source changes and run the development server |
| `pnpm typecheck` | Type-check every package and the root scripts |
| `pnpm check` | Type checks and a Node load of the server modules and build script |
| `pnpm test` | Build and run each package's Node.js unit/integration tests |
| `pnpm test:ui` | Build and run Playwright against a separate server on `4327` |

- Reproduce non-trivial bugs before fixing them and add a meaningful regression check. Run the checks relevant to changed behavior; documentation-only edits need link, content and diff checks rather than a full application test run.
- For UI changes, verify affected desktop/mobile states in the rendered interface. Browser tests require installed Google Chrome and use an isolated headless profile; leave the development server running.
- Run build-dependent test suites sequentially because they share `packages/web/dist/`. Do not delete, skip or weaken tests to obtain a passing result.
- Review the final diff for omissions, unrelated edits and sensitive data. Run `git diff --check`; explicitly check new untracked files as well.
- Report changed files, actual verification results and anything unverified or blocked. Distinguish pre-existing failures from regressions. Write code-review findings in Korean unless requested otherwise.
