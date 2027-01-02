# Saving and loading files

Read this before you change how a Note, ERD, Flowchart or Drawing is loaded, edited, saved, synced, reloaded or deleted. Most rules here exist because breaking them lost user content.

## Save chains

Notes:

```
Editor onUpdate → handleNoteChange → saveNote → setNotes + IndexedDB (after 800 ms) → cloud sync (after 1600 ms)
```

Drawings:

```
Excalidraw onChange → useDrawingReports (at the end of a stroke, every 500 ms during one, on close)
  → handleDrawingChange → drawingsRef (the newest content, synchronous) → one timer, one running save (at least every 3 s)
```

- Never save Drawing content captured earlier: `useDrawingChangeHandler` reads the newest file from `drawingsRef` when a save starts, and what is drawn during a save waits for the next one. The workspace counts as saving until nothing waits.
- Never push the canvas's own content back with `updateScene`: it replaces everything on the canvas, a stroke in progress included. `useDrawingReports` pushes only content that came from elsewhere, compared with `drawingContentKey`, because the server signs image URLs again on every load.
- A silent `selectDrawing` keeps newer strokes unless the file was really replaced (`reloadedDrawingData`), such as by Restore version. Kept strokes stay based on the version they were drawn on: then `selectDrawing` calls neither `showServer` nor `showDraft`, or the save would overwrite a teammate's newer version.
- After code saves generated content with `saveDiagram` or `saveFlowchart`, call `triggerDebouncedSync()`. The save only reaches the browser's own storage; the call sends it to the server.
- `saveCanvas` in `useAutoSave` skips a canvas that the last save already wrote (`isCanvasSaved`). Never skip an edit by the time since the last save: that loses the last edit. References are compared, so a direct save passes the canvas's own `edges`, not React Flow's styled `getEdges()`.

## Which version a save is based on

A save must send the version of the content its own editor shows, or the server cannot refuse an edit that would overwrite someone else's. Each `WorkspaceProvider` (the page, every split-view pane, every tab) has its own `ShownDocuments` (`src/lib/shown-documents.ts`).

- Call `showServer` or `showDraft` in a loader only for content it really puts on screen. Reading a file for anything else, or dropping a late answer, must not call them.
- Save drafts of an open file with `shown.save(...)`, not `localPersistence.saveDraft(...)`: the draft then keeps its `base_version`, and an edit made during an upload continues from the uploaded version (`src/lib/draft-lineage.ts`).
- Drop an uploaded draft of an open file with `shown.dropUploaded(...)`, not `localPersistence.deleteDraft(...)`: the next edit is then based on the uploaded version, and the server does not refuse it.
- The version cache in localStorage (`diagram_versions`) is shared by all tabs and moves on every read. Use it only for drafts without a base and for this browser's own renames.

## A file that cannot be loaded

- Read a file with `loadFile` (`src/lib/file-load.ts`). Never treat a failure as an empty file: an empty canvas that can be edited is saved over the real one. When opening fails, no file is active, `<kind>LoadFailure` in the workspace says why, and the route shows `FileLoadFailed` with "Try again", or "not found" for a 404 and a file in the Trash.
- A draft that was not sent yet still opens, for a Drawing, a Flowchart and a listed Note. An ERD shows the message and keeps its draft: the draft has no name, Project or role, so it opens when the file loads.
- A silent reload that fails changes nothing on screen and sets no failure. Only the load of the file opened last may end `isItemLoading` or change the active file; a late answer for a file that was left does neither.
- Keep the same elements around the route in `FileWorkspace` whether or not a file is open. Another element tree mounts the route again each time a load closes the file, and the new route loads it again without end.
- `handleFlowchartChange` ignores the canvas while the flowchart's `data` is `undefined`, because the canvas also reports itself before the file is loaded.
- A DB Client is not in the workspace: `DbClientEditorRoute` loads it and keeps its own failure, and `AppLayout` loads a second copy for the AI Assistant. "Try again" has to load both. After a change of user a failed load closes the DB Client, because what is on screen gives no access.

## A save that fails

- **The browser refuses to store an edit** (full storage, for example): the edit is only in this tab. Send every save of a file through `failedSaves.run` (`src/lib/failed-saves.ts`) in `WorkspaceProvider`, which shows one red message per file, tries again after 5 s, 10 s and then every 30 s, and warns before the tab closes. A save function answers `false` or throws when it failed; never sync, broadcast, cache or clear `waiting` after such an answer. Only the newest save of a file counts.
- **Leaving a file**: `flushPendingSaves` throws an `UnsavedChangesError` while an edit is not stored. Wrap it in `savedBeforeLeaving` and stop when that is false; the message is already on screen, so show no other one. Links and Back wait in `attachSaveGuard` (`src/hooks/useLeaveGuard.ts`). Content that has to disappear at once, such as a revoked Team, uses `leaveWithoutSaving`.
- **Reloading**: a refresh does not replace a file with a failed save. Load latest and Restore version do, inside `failedSaves.holdDuring`, so that no try writes the old edit over the new content. `showServer` and `showDraft` drop the failed save, because the edit is no longer on screen.
- **Deleting**: each `delete*` of the four file types answers `true` only when the file is in the Trash, for a Guest too. `failedSaves.deleteFile` then drops its failed save. Without that the page of a deleted file cannot be left, and a try during the delete takes a Guest file out of the Trash.
- **The server does not take a draft**: it is safe in the browser, so show no red message and keep nothing open. "Sync Failed" stays in the header, and one timer for the page and its panes (`src/lib/draft-uploads.ts`) sends it again every 30 s. Drafts refused with a 4xx other than 408 and 429 wait for an edit, a click or a reload. A 409 keeps its own conflict flow.
- When an upload worked but `markSynced` failed, `noteUnmarkedUpload` remembers the new version. Without it the next upload has the old base, and the server reports the user's own upload as someone else's.

## A save whose answer got lost

The server stored the save, but the browser never heard so and sends the draft again with the old `expectedVersion`.

- Give every upload a `saveId` (`uploadId` in `src/lib/draft-uploads.ts`): `series` is this browser plus the draft's `chain`, `at` is the draft's `updated_at`. The four files keep the last one in the `last_save` column, and `compareWithLastSave` (`server/lib/last-save.ts`) tells the user's own save from someone else's: the same save counts as stored, a newer one of the same series goes on top of it, and everything else stays a 409.
- A write that changes content must raise `version`. `last_save` repeats the version it was written with, so a write that raises `version` without knowing the column (rename, Restore version, MCP, an older server) makes it out of date, and the next save is a conflict again. Such a write never has to clear it.
- After Restore or Import Database, `raiseFileVersions` (`server/lib/restore-versions.ts`) gives every file that changed a version that no browser has seen. Without it, a refused draft would be accepted once new saves reach the version it is based on. Until that is done a file can have an older version than the one on screen, so a save based on a newer version than the stored one is always a 409: pass the base to `compareWithLastSave`. The page keeps showing the files from before the Restore, so the Reload button of its message stays until it is used.
- Write a new save path with `writeOnVersion` (`server/lib/versioned-write.ts`), and write `lastSave(...)` in the same statement as the version.
- An ERD is written in several steps. Until the last one the column says when the newest step began, and a save of the same series gets a 503, which the browser sends again. After 60 s without a step the save goes on top, and a save that failed gives way at once (it leaves the time 0).
- An ERD save may still be running when another one takes its version over. Send every write after the claim through `writeStep` (`server/routes/diagrams/save-service.ts`, `save-tables.ts`): one transaction whose first statement renews the claim on that version. If the claim is gone, the step writes nothing and the save ends with a 503, or with a 409 when the newer version is someone else's, never as saved. A check outside that transaction leaves a gap.
- Keep the claim in its own transaction: SQLite has one connection, so otherwise it lands in the middle of the other save's step. Do not put the whole save in one transaction either: on SQLite, what other requests write meanwhile becomes part of it and is rolled back with it.
- The discontinued Supabase schema has no `last_save` column. Ask `keepsLastSave()` before you read or write it; `lastSave(...)` and `versionAndLastSave()` already do.
- `server/lib/prisma.ts` omits `last_save` from every result, so it never reaches a client. Select it with `versionAndLastSave()`.

## Loading an open Note or Flowchart again

- **Refresh, role change, focus sync** (`refreshActiveDocument`, `silent`): an edit made before or during the load stays on screen and is saved. **Load latest and Restore version** (`replaceActiveDocument`) show the server's version and drop the edit; when that version cannot be loaded, nothing changes and the user can try again.
- When an edit stays on screen, call neither `showServer` nor `showDraft`, so the server still refuses the edit when someone else saved. `shown.versionsAhead()` tells a newer answer from one that is older than this editor's own last save.
- `OpenFileEdits` (`src/lib/open-file-edits.ts`) is the state the auto-save, the loader and Load latest share. Do not use `isRefreshing` in the save timers: it is the value from the render that made the edit.
- While `waiting` names a file, a refresh keeps its content. Whatever stops the timer of an edit has to save that edit first and then clear `waiting`, unless a newer edit took its place. `flushPendingSaves` does so for the waiting Flowchart on every page, because the route can change before the file is left, and for the Note with `saveNoteNow`: until its timer fires, only the timer has the new text.
- Undo never goes back past a version that replaced what is on screen, or the auto-save stores the old content again. A loader that shows content from elsewhere puts it in `OpenFileEdits.loaded`; the editor empties its history only when it replaces its own content with exactly that. Own saves that come back, the same version loaded again, an edit that a refresh keeps, and changes of the AI Assistant stay undoable. In a Note, `addToHistory: false` is not enough: use `clearUndoHistory` (`src/lib/tiptap/undo-history.ts`).
- Load latest is answered by the mounted editor route (`useLoadLatestRequests`), because in split view the workspace behind the panes has the same file open.

## File identity

- Every file has a numeric `id` and a UUID `uid`, and callers pass either one. Match both: `String(d.id) === String(key) || String(d.uid) === String(key)`. Comparing `d.uid ?? d.id` misses a file that has a `uid` when the caller passes the numeric id.
- The client creates the `uid` (`crypto.randomUUID()`) and the server stores it. Prefer the `uid` in URLs; the server save also accepts a numeric id and fills in a missing `uid`.
