# Notion work-log writing profile

## Purpose

Define a reusable writing format for evidence-based work logs. Empty dates and holiday labels are not evidence of completed work. Only the user's selected source records supply facts for a draft.

## Writing conventions

- Generated task titles, issue summaries, work descriptions and pending descriptions are written in Korean, even when selected sources are English. Write for non-developers who have not read the code: explain the problem, actual behavior change and recorded work impact in everyday language. Keep necessary product names, technical identifiers and structured source references unchanged. The schema and server reject generated prose without Hangul; this is a language-presence check, not proof of grammatical correctness. Raw source text and existing drafts are not translated automatically.
- Dates contain distinct work items, each named by project and the actual change. Related repository changes can belong to one work item.
- **이슈** describes the concrete problem, product requirement, policy or reason for the change. It is not the opening instruction to an assistant.
- **해결** explains actual changes, decisions and their reasons, scope, exceptions and compatibility conditions in direct Korean sentences. Describe what the code does instead of listing variable, function, constant or table names and file paths. Use one main change per item and split long sentences. Keep a technical name, version or error code only when essential to distinguish the problem or change, in parentheses after its plain-language explanation. Preserve supported thresholds and measurements with their units; do not reduce a substantive change to a vague phrase such as "처리 보완" or infer effects absent from the sources.
- **검증** describes checks actually run, their scope and results, existing failures, and limits. Local checks, external integration, commits and deployment are distinguished.
- **남은 작업/범위** appears when there is recorded pending work. Proposals and deferred work remain uncompleted; no new plans are inferred.
- Sections vary with available evidence. Some items need only issue and resolution sections, while others also contain verified results. Omit empty placeholder sections.
- Some items have a final **참고** section. Raw commit subjects and repeated source references are not used as the body of the work explanation. Put source IDs, excerpt IDs and commit references in their structured fields rather than in generated titles or prose; the server collects references under **참고**.

## Report depth

- A Korean title identifies the project or area and the concrete work purpose or behavior change. Retain necessary product names, but do not use code identifiers or an English commit subject as the task title. Group related changes into a meaningful work item rather than listing sessions or commits as the work itself.
- Describe what failed or was missing, what changed and why, where it applies, and what was checked or remains unconfirmed when the selected evidence supports those facts. Simple work can be short; complex work needs enough detail to explain decisions and constraints.
- Preserve distinct changes and their recorded reasoning instead of replacing them with category labels. Do not attach unrelated work or incidental environment warnings as the issue for another task; require a recorded investigation or action that connects the issue to that work.
- Work descriptions support up to 12 items of 400 Unicode code points each. Pending descriptions keep their 6-item limit and share the 400-point text limit. Titles remain bounded at 120 points. These are ceilings, not targets; avoid repetition and filler.
- A conversation may support up to three distinct problem statements, each tied to an actual excerpt reference. Do not repeat the same problem or invent one to fill the structure.
- Preserve supported before/after measurements, test scope and counts, reproduction results, runtime/environment distinctions, and outstanding limits. A source claiming an improvement is not proof of its effect. Assistant-only completion claims remain unverified; verified result sections still require the selected verification notes.
- Reference records supply writing conventions only. Do not copy their private identifiers, project facts, test counts or outcomes into prompts, fixtures or new work logs.

## Application acceptance

- Daily AI drafts retain the app's date and task headings and put work descriptions inside **해결**, followed by grounded **검증** when available.
- Omit empty sections. Keep explicit failure, non-execution and pending statements. Notes labelled **남은 작업:** or **남은 범위:** appear in **남은 작업**.
- Keep source coverage and validation; collect unique source references under **참고** once per task. Use an original solution source only when no generated description covers it.
- Generate solution source references and their descriptions together in the same response item. Require work descriptions for context-bearing commits and work or pending descriptions for solution conversations; only context-free commits and eligible notes may fall back to their original text. Pending descriptions use conversation references only, including when the related work combines commits and conversations.
- Generate each conversation issue's source reference, summaries and excerpt references together inside its task. Require one to three summaries and allow only excerpt references belonging to that conversation. Issue notes keep their original text without generated summaries. Reject missing or mismatched evidence; distinguish missing issue explanations from the daily ten-task limit in errors.
- A conversation can support both **이슈** and **해결** within the same task. Extract the problem, recorded investigation or changes, and explicitly pending work separately; do not reduce a conversation to its problem alone. Merge related commits when available, but retain conversation-backed work without a commit. Conversation-based pending descriptions appear in **남은 작업** and must cite a conversation assigned to that task. Keep proposals and assistant-only completion claims distinct from confirmed execution. Do not reuse the conversation across tasks or treat it as verified test or deployment evidence.
- A conversation containing only pending work can be covered by **남은 작업** without inventing completed work or repeating the transcript under **해결**. Context-bearing commits still require a work description. Actual missing description coverage remains an error; never attach unsupported references merely to make validation pass.
- Use only current selected commits, notes and reviewed conversations as factual input. This profile is writing guidance; historical outcomes, counts, account data and project facts are not copied into prompts or new records.
- Keep existing saved drafts, raw local generation and weekly summary structure. New Notion record toggles show the first task title (with a count for additional tasks); keep the duplicate marker in a gray footer and recognize legacy marker titles. Existing drafts adopt the writing format only on regeneration. Do not rewrite historical Notion pages.
