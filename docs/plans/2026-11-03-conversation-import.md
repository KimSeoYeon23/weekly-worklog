# Local Conversation Import Implementation Plan

> Historical implementation plan (2026-11-03). Scope and constraints describe this stage of development. See the [README](../../README.md) for current behavior and setup.

**Goal:** Read existing Codex and Kiro CLI conversations without manual export, let the user select and preview the exact text, and use that selection with commits/notes to generate readable daily drafts.

**Architecture:** A read-only local transcript adapter indexes supported JSONL formats. Kiro's official local session-list command provides workspace metadata; Codex session headers provide cwd. Protected APIs list sanitized metadata and freeze a selected preview in memory. Existing generation consumes only a valid frozen preview, never arbitrary client transcript text or session paths. Reuse the existing structured model output, paid-request lock, redaction and v1 daily draft persistence.

**Tech stack:** Existing Node filesystem/child-process/crypto, React, TypeScript and test tooling. No dependencies or background inference.

## Scope and acceptance

- Both sources are opt-in through a local "대화 불러오기" button; no manual /chat save, account login, session resume, model call or transcript modification. Only user/visible assistant text is read. Exclude system/developer instructions, reasoning, tools/results, images, code fences and sensitive-looking text.
- Restrict workspaces to canonical WORKLOG_ROOT descendants. Kiro CLI metadata is read with `chat --list-sessions --all-cwds --format json`, never a prompt. Codex reads supported session headers. Read only regular non-symlink JSONL files below configured source roots. Never accept a client path/native session ID. Return random app references instead.
- Filter actual messages by the selected KST date range, including old conversations continued during the week. Kiro responses without their own timestamp use the preceding prompt timestamp and are labelled as AI statements, not verified results. No mtime-based date assignment.
- Bound discovery/read time, candidates and bytes; report missing providers, unreadable files, unsupported records and truncated scans honestly. At most 200 candidate files, 64 MiB/file and 256 MiB/list operation. Preserve available valid conversations on partial provider failure.
- Keep per-day conversation excerpts <=6,000 characters using bounded recent messages, per-message <=1,500 characters; indicate code removal/clipping. At most five selected conversations and <=30,000 characters in a generation preview; reject oversized combined previews rather than silently discard chosen conversations.
- A preview returns exactly the text eligible for transmission and a 15-minute in-memory snapshot reference. Changing selected conversations or range clears the client preview. Editing source files after preview cannot silently change the model input. Maximum ten live snapshots. Nothing from the conversation list, selection, preview or native IDs is saved to browser storage; only generated work drafts use existing v1 persistence.
- AI generation accepts a validated preview reference and obtains sources server-side inside the shared lock. Require original date/source references and source coverage. Conversations can support issues/work descriptions, never verified test/deployment results. Distinguish discussions/plans from completed work and mark assistant claims as unverified. Preserve existing drafts on all failures/cancellation.
- Add a source-panel conversation section consistent with the existing Swiss neutral/blue interface. Show provider, relative project, title, period, excerpt size and truncation; checkbox selection, text search, local preview and clear selection. Preview is required before selected conversations can be sent. Keep Git, local raw drafts, notes, weekly summaries and Notion publication behavior intact.
- Security tests cover auth/origin, client path injection, root escapes, symlinks, malformed/oversized/incomplete JSONL, sensitive text, reasoning/tool exclusions, preview expiry/change isolation, unsupported provider failures and input spoofing. Mock provider/temporary files for tests; real conversations are locally inspected without logging message bodies/native IDs. A real-data model test requires a user-designated conversation.

## Build sequence

1. Add failing source adapter/security/snapshot tests. Inspect only metadata/field shapes of actual source formats; do not log private text or native session identifiers.
2. Implement shared redaction, bounded local import service and protected list/preview APIs. Add AI source adaptation and model output tests.
3. Add typed API parsing, ephemeral state, source-panel controls and busy locks. Add browser coverage for both providers, preview-only behavior, cancellation/failure, generation, persistence exclusion, period reset and mobile layout.
4. Update README/help and check scripts. Run `npm run check`, `npm test`, `npm run test:ui` sequentially where builds share dist. Review security and rendered states. Keep live server 4317; tests use 4327.

## Confirmed references and constraints

- Codex supports official read APIs: https://learn.chatgpt.com/docs/app-server . This implementation reads supported local transcripts directly so it cannot resume threads or trigger session initialization. Internal formats can change and unsupported formats are reported.
- The initial adapter targeted the Kiro CLI 2.37.1 local format: Prompt/AssistantMessage records, text/thinking/toolUse content, and prompt timestamps. Official session-list JSON supports all workspaces. https://kiro.dev/docs/cli/chat/session-management/
- No cloud-only histories, Kiro IDE imports, scheduler, automatic Notion writes or cross-device sync in this change.
