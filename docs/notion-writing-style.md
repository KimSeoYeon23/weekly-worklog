# Notion work-log writing profile

## Purpose

Define a reusable writing format for evidence-based work logs. Empty dates and holiday labels are not evidence of completed work. Only the user's selected source records supply facts for a draft.

## Writing conventions

- Dates contain distinct work items, each named by project and the actual change. Related repository changes can belong to one work item.
- **이슈** describes the concrete problem, product requirement, policy or reason for the change. It is not the opening instruction to an assistant.
- **해결** explains the actual changes in grouped, direct Korean sentences. Essential product names and identifiers are retained when needed to distinguish scope; implementation details do not replace the explanation.
- **검증** describes checks actually run, their scope and results, existing failures, and limits. Local checks, external integration, commits and deployment are distinguished.
- **남은 작업/범위** appears when there is recorded pending work. Proposals and deferred work remain uncompleted; no new plans are inferred.
- Sections vary with available evidence. Some items need only issue and resolution sections, while others also contain verified results. Omit empty placeholder sections.
- Some items have a final **참고** section. Raw commit subjects and repeated source references are not used as the body of the work explanation.

## Application acceptance

- Daily AI drafts retain the app's date and task headings and put work descriptions inside **해결**, followed by grounded **검증** when available.
- Omit empty sections. Keep explicit failure, non-execution and pending statements. Notes labelled **남은 작업:** or **남은 범위:** appear in **남은 작업**.
- Keep source coverage and validation; collect unique source references under **참고** once per task. Use an original solution source only when no generated description covers it.
- Use only current selected commits, notes and reviewed conversations as factual input. This profile is writing guidance; historical outcomes, counts, account data and project facts are not copied into prompts or new records.
- Keep existing saved drafts, raw local generation and weekly summary structure. New Notion record toggles show the first task title (with a count for additional tasks); keep the duplicate marker in a gray footer and recognize legacy marker titles. Existing drafts adopt the writing format only on regeneration. Do not rewrite historical Notion pages.
