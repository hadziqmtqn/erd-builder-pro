# Flowchart design defaults

Read this before you create or change a Flowchart. Follow the user's AI Rules (`workspace_get_rules`, `user_rules.flowchart`) and direct instructions first. Keep an existing chart's style (shapes, wording) unless the user asks to change it.

Rules marked (checked) are also checked by the app when you propose; its warnings come back in the preview.

## Scope

- One flowchart, one process with one goal ("Checkout", "Reset password"). If the process has more than about 25 steps, split it and link the parts by name.
- Say who the chart is for: a user flow (screens and actions), a system flow (services, queues, jobs), or a business process (people and approvals). Do not mix levels in one chart.

## Structure

- One start and at least one end, both `oval`. (checked: an oval exists)
- Every symbol is connected, and every path reaches an end or a clearly named hand-off. (checked: no unconnected symbols)
- Loops go back with a labeled edge.

## Shapes

- Start and end: `oval`.
- Action or step: `rectangle`.
- Decision: `diamond`.
- Input or output (a form, a file upload, a message shown): `parallelogram`.
- Data store: `database`; a document or report: `document`; an external service: `cloud`.

## Decisions

- A decision is a yes/no or short-choice question ending in "?".
- A decision has at least two outgoing edges. (checked) Every one of them has a label (`Yes`/`No`, or the choice).
- Cover the unhappy paths the user cares about: failure, timeout, invalid input, not allowed. Each leads to a step or an end, never nowhere.

## Labels

- Steps start with a verb in the present tense: "Validate cart", "Charge card", "Show error".
- Short: under about 6 words.
- Use the same names as the product and the ERD (tables, statuses). If a step changes data, name the table or status ("Set order status = paid").

## Editing an existing chart

- Send the whole chart, not only the new part. Keep existing labels the same: the app matches symbols by label to show what you removed, and a removal always needs the user's Allow once.
- Never reuse a label for a different step.

## When you finish

In the preview, list symbols and connections added, changed, or removed; any unhappy path you added or chose not to add; and the warnings the app returned.
