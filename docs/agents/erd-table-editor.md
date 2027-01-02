# ERD table editor

Read this before you change `ERDTablePopover`, `PropertiesPanel`, `useEditingEntity`, `useAutoSave` for an ERD, or `handleEntityUpdate`. An edit here passes three stages: text that is still being typed, an edit that waits in the editor (300 ms), and a canvas that waits for the auto-save (800 ms). Every way to leave has to send all three.

## Opening and placing it

- `ERDTablePopover` wraps `PropertiesPanel`; its DBML tab is read-only with Copy. Edit in the table menu, a double-click and ✎ in the Explorer open it (`useEditERDTable()` from table nodes, a stable function).
- It floats next to the table on the side `choosePopoverSide` picks (away from related tables), after at most one camera move. Pan, zoom and drag are locked until Esc, a click on an empty area or close. Clicking another table moves it.
- Pin docks it beside the canvas. By default it docks when the pane is at least `DOCK_MIN_WIDTH` wide, and on phones.

## Its own copy of the table

- `PropertiesPanel` edits its own copy of the table, held by `useEditingEntity`. When the table changes outside the editor (Undo, Redo, a reload, Import SQL), the copy follows it and keeps only the edits that are not sent yet; `rebaseTable` (`src/lib/table-rebase.ts`) moves them onto the new version field by field.
- Send an edit with the hook's `syncWithParent`. It puts the edit on the latest version of the table and sends nothing for a field that was left unchanged.
- `syncWithParent` also checks new names. A column name that another column has, and a table name that another table on this canvas has, never go out: the column or the table gets its name on the canvas back (`src/lib/column-names.ts`, `src/lib/table-names.ts`).
- `handleEntityUpdate` checks the table name again against the canvas of the file that the edit was made in, because React Flow may be empty or hold the next file by then. The old name stays and the other edits are saved. A refused name is not a failed save: never return false for it and never keep the file open.

## Text that is still being typed

- Leaving a field in any way is the same as a click outside it. A field that is removed (Esc in More settings, Back, Ctrl+Shift+F, a closed editor) gets no `onBlur`, so show the text of a field with `typeText` of `useEditingEntity`, never with `setEditingEntity`. That puts it in `waitingTableEditRef`, so everything that sends a waiting edit also sends typed text, and closing the page asks first.
- `left` is what the field's `onBlur` makes of the text. Keep the two equal.
- Nothing goes out while typing, so call `flushPendingSaves` only when the user leaves something.
- An emptied name goes back to the name on the canvas (`takeBackEmptyNames`), except after a real `onBlur`.
- A hidden tab is not left, because the user can come back and go on typing. It calls the ref with `keepsTyping`, which saves the text without changing the field and leaves a name that cannot be used waiting, without a message.

## An edit that waits in the editor

- An edit made with a button is sent after 300 ms. Until then neither the canvas nor the auto-save knows about it; `waitingTableEditRef` (`src/hooks/useWaitingTableEdit.ts`) holds it.
- `flushPendingSaves`, a hidden tab, a change of file or view, and closing the editor send it at once. Until the browser has stored it, closing the page asks first, and `flushPendingSaves` waits for a save that already runs.
- `handleEntityUpdate` saves it to the file it was made in, even when the next file is already rendered. A handler that can run late compares its own `activeDiagramId` with `openCanvasRef`, never writes to the canvas of another file, and skips a table that is gone.
- Never save an empty canvas while its file loads.

## An edit that waits for the auto-save

- The canvas is saved 800 ms after the last edit, and a change of file or view cancels that timer. `useAutoSave` then saves the edit to its own file, with the canvas of the last commit, also when a link or Back changes the route without `flushPendingSaves`.
- Keep that save in the clean-up of a `useLayoutEffect`. It has to start before the table editor sends its waiting click, because the save that starts last wins.
- React can show the next page before it has rendered a click that was already saved. `sentCanvasRef` holds that newer canvas; an immediate save outside `handleEntityUpdate` that must survive this sets it too.
- Skip that save when the user has signed out, because the draft would have no owner.
