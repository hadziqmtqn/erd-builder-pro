# Flowchart

Read this before you change the Flowchart canvas, its groups or the content the AI Assistant adds. Loading and saving follow [saving-and-loading.md](./saving-and-loading.md).

## Groups

- A group is a title on a Start node, stored as `section` in its data, plus every symbol reachable from it. There is no group object: find the members by walking the edges from the Start nodes with that `section`. Delete Group, Move Group, export and the AI context all do this.
- Name a group by the `groupId` of its Start node, and by its `section` only when there is none. Add Symbol generates a `groupId` only for a symbol with the label "Start", so not every group has one.

## Content from the AI Assistant

- Keep the hard limits `MAX_AI_NODES` and `MAX_AI_EDGES` (`src/components/ai/actions/flowchartActions.ts`).
- Derive node ids from the content (`hashStr(JSON.stringify(parsed))`), so that the same answer gives the same ids.
- `applyInsertBetween` resolves the source and target by group id first, then index, then label.
- Show the preview with the differences before anything is applied.

## Edges

- A selected edge overrides both `markerEnd` and `markerStart`. Changing only one puts the arrows out of line.

## Performance

- Do not block position changes during a drag. Filter only `select` changes.
- Do not update `setActionContextData` during a drag; it is debounced by 500 ms, because each update renders the chat again.
- Use the one `emptySetRef` for an empty selection. A new `Set` computes every node again.
