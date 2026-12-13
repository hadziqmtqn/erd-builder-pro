# Notes and spec documents

Read this before you write or change a Note. Follow the user's AI Rules (`workspace_get_rules`, `user_rules.notes`) and direct instructions first. Write in the language the Note already uses, or the user's language for a new Note.

## General

- Edit, do not rewrite. Use `update_note` with `mode: "append"` to add at the end. Use `mode: "replace"` only when the user asked to rewrite the whole Note; it needs the user's Allow once, and the old content is kept in history.
- One heading level per idea (H2 for sections, H3 inside). Short paragraphs, lists for steps and requirements, tables for comparisons.
- State facts you know and mark open points as "Open question:". Never invent numbers, dates, owners, or decisions.
- Refer to ERD tables, columns, and Flowchart steps by their exact names so references stay valid.

## Spec documents in a project

A project can hold a spec set. Keep each document to its own job and link the others instead of repeating them.

### PRD (Product Requirements)
Problem; target users; goals and non-goals; user stories or jobs ("As a ..., I want ..., so that ..."); requirements, each with an id (`R1`, `R2`) and acceptance criteria; success metrics; open questions.

### TRD (Technical Requirements)
Architecture overview; components and their responsibility; data model summary pointing to the ERD (do not copy the schema); APIs and integrations; security, privacy, and access rules; performance and limits; risks and alternatives considered.

### Implementation Plan
Ordered phases or tasks, each with: goal, files or areas touched, the requirement ids it covers, dependencies, and how it is tested. Small steps a coding agent can finish and verify one at a time.

## Keeping documents consistent

- When you change the ERD or a Flowchart, check whether the PRD, TRD, or Implementation Plan mention the changed names and propose matching Note updates in the same proposal.
- When a requirement changes, update its acceptance criteria and the plan steps that cover it.
- If documents disagree, do not pick one silently: list the conflict for the user.

## When you finish

In the preview, name the Note you changed and summarize the change in one or two lines.
