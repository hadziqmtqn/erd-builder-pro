# ERD canvas

Read this before you change relationships, drag and routing, schema diff, the Explorer, or the panels around the ERD canvas. The table editor has its own file: [erd-table-editor.md](./erd-table-editor.md). DBML, SQL and Laravel are in [erd-schema-text.md](./erd-schema-text.md).

## Relationships

- One foreign key column points to at most one primary key. Several foreign keys in one table may point to different tables.
- `canRelateTypes` (`src/lib/relation-types.ts`) is the only rule for which types a relationship can link; the canvas, the DBML reader, the DBML linter and the Laravel reader all ask it. Types of one family match (integers, text, `DECIMAL`/`NUMERIC`, `DATETIME`/`TIMESTAMP`, two enums) and lengths do not count; any other type matches only itself. `TINYINT` is no integer here because DBML and SQL read it as `BOOLEAN`.
- An import may link types the rule refuses. So an edit removes a relationship only when it makes matching types stop matching, and moving an end on the same column asks nothing.
- Compare relationships by a key made of both endpoints, sorted, and fall back to column names, because saved ids can be stale.
- A column has four handles: `-target` and `-source-l` on the left, `-source` and `-target-r` on the right. After a flip (the user drags from the primary key to the foreign key), compute the suffix again from the positions: an edge with a suffix that does not fit its side is saved but not drawn.
- Canvas-drawn edges are not normalized, so `edge.source` can be the primary key. Lists that put the foreign key first use the `is_pk` rule from `onConnect` (`src/lib/erd-relationship-list.ts`).
- Move the end of an edge with `reconnectEdge()` from `@xyflow/react`. Removing the edge and connecting again makes it snap back.
- After the order of columns (`sort_order`) changes, call `updateNodeInternals`, or the edges keep the old handle positions.

## Deleted columns

- Delete a constraint or index that uses a deleted column as a whole. Never keep it on the columns that are left: a narrower unique rule refuses valid rows. Only a primary key stays, on the columns still marked as the key.
- Code that takes a column out of a table also takes its `constraints` and `indexes` from `fitTableDetails` (`src/lib/table-details.ts`). Every export does the same, because older versions saved ERDs with the id of a deleted column.

## Drag, routing and overlap

- `styledNodes` and `styledEdges` keep their references: create a new object only for a node whose selected state changed. Keep `defaultEdgeOptions` memoized, and filter `type: 'select'` changes before forwarding them to React Flow.
- While an endpoint table is dragging, `ERDRoutedEdge` uses `routeErdEdgeWhileDragging` (direct, then boundary lane, then the plain route that may cross a table). It skips the A* grid search and never uses the outside lane. The drop flips `dragging` and routes fully with `routeErdEdge`. Measure with `npm run bench:erd-routing`.
- `constrainTableChanges` ignores position changes with `dragging: true`, so a dragged table follows the cursor over other tables. React Flow's final `dragging: false` change (sent before `onNodeDragStop`) separates it, so the saved position is the separated one. This covers `ERDView`, `NotesCompanionPane` and `constrainDbClientChanges`.
- Do not take a history snapshot on drop. The only one is in `handleNodeDragStartLocal`, so Undo restores the positions from before the drag in one step.
- `separateMovedTables` returns the nearest free spot: the best straight shift first, then closer diagonal combinations of the same offsets. It is never farther than a straight shift, a tie keeps the straight one, and other tables never move. `separateTables` calls it per table on import and size changes. Run `npm run bench:erd-separation` after changing it.

## Camera and selection

- Move the camera with `setViewport` or `setCenter`, not `fitView()`: React Flow 12 queues `fitView` behind a no-op nodes update that `ERDView` drops, so nothing happens until some other node changes.
- `elevateEdgesOnSelect` is off. `styleErdEdges` raises the selected edge (hover stays above it).
- Edge colors come from CSS variables (`--edge-color`, `--edge-selected`), so they follow the theme.

## Schema diff and merge

- `computeSchemaDiff` matches tables by lowercase name.
- `isDiffMode` blocks all editing (double-click, menus, delete) while the user reviews a diff.
- `handleApplyMerge` calls `saveDiagram` and then `triggerDebouncedSync`; the merge is not saved without them.

## Explorer and DBML drawer

- The Explorer, the table editor and the DBML drawer belong to one ERD pane and live in its `ERDView` state, so split panes keep their own. Render them inside the pane's `ReactFlowProvider` and move the camera with `useERDCanvasFocus()`. A control outside the pane moves nothing, or the other pane.
- **Explorer** (`ERDExplorer`): its tab, searches, last clicked rows and relationship editor are `ERDExplorerState`, held by `useERDPanels`, so reopening it keeps them. Opening the table editor closes it, and it stays closed when the editor closes. A click on the empty canvas or a table closes it. Read-only files and the DB Client get it without edit buttons.
- A click on a row highlights the table (or both tables of a relationship) and its lines. Do not dim the other tables. Move the camera only when `isVisibleBesidePanel` (`src/lib/erd-panel-geometry.ts`) says the target is not fully visible in the area the Explorer leaves free.
- Clicking a relationship line opens its editor in the Explorer when the diagram can be edited. `AppLayout`'s `RelationshipPropertiesModal` opens only for a read-only or production-database diagram, and a DB Client view opens its own modal from `DbClientEditorRoute`.
- **DBML drawer** (`ERDDBMLDrawer`): keep it mounted while closed, so an unapplied draft survives.

## Right panel

- The app-wide right panel (`rightPanelMode`: AI Chat, History, Repository) is an overlay drawer below the header. It never narrows the panes or collapses the sidebar.
- `SchemaDiffOverlay` ends where the panel starts, with `useRightPanelInset` (`src/hooks/useRightPanelInset.ts`). Measure the own pane, because in split view the panel does not reach every pane, and read the panel's `offsetLeft`, because its rectangle still moves while the panel slides in.
- A bar without room for one line wraps. Never let it scroll sideways, or its last button is out of sight. When the panel leaves less than `REVIEW_BAR_MIN_WIDTH`, as on a phone, the bar keeps the whole pane.
