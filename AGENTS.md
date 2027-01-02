# ERD Builder Pro — Agent Memory

## Project Overview

All frontend DB access goes through `apiFetch` → Express → Prisma — no direct DB client in frontend. DB modes: pure PostgreSQL (main, web) and SQLite (Desktop/CLI). Supabase mode (`SUPABASE_URL` is set) is discontinued (DATA-007): it gets no new features, fixes or tests. Its code stays until the owner approves the removal.

**Features**: Notes (Tiptap), ERD (React Flow), Flowchart (React Flow), Drawings (Excalidraw), AI Assistant.

**DB mode detection** (see full table below): `DATABASE_URL` + `SUPABASE_URL` env vars. Local auth routes use `useLocalAuth()`. Prisma 7 with driver adapters (`@prisma/adapter-pg`, `@prisma/adapter-better-sqlite3`).

## Contribution Rules

Full rules are in [`CONTRIBUTING.md`](./CONTRIBUTING.md). In short:

- Work starts from an issue on the [ERD Builder Pro Roadmap](https://github.com/users/hadziqmtqn/projects/8). Roadmap IDs (`CLD-008F`, `BUG-016`) are assigned by maintainers only; never invent one.
- Branch from the latest `master` as `<type>/<id>-<short-name>` (`feat/cld-008f-cloud-import-lockdown`), or `<type>/issue-<number>-<short-name>` before triage. `development` is not used.
- Commits use `<type>(<ID>): <description>`. PRs target `master`, are written in English, and include `Fixes #<issue>`.
- One roadmap ID per branch and PR. `npm run lint` must pass.

## Product and Security Rules

These rules constrain code in every mode. Do not weaken them to make a feature easier.

- **One Team model.** Every document belongs to a Personal Workspace or a Team. Do not add private packages, private forks, or a second nested Team.
- **Server-side authorization only.** Every Team-scoped request re-checks membership, member status, and entitlement on the server. Browser state, cached grants, and Team IDs from the client are never proof of access.
- **Generic not-found.** A resource owned by another user or Team returns the same not-found response as a missing one. Never reveal that a protected resource exists.
- **Locked Team keeps data.** When a Team is locked or revoked, deny Team access per request and keep its data. Never delete documents as a licensing reaction. The Personal Workspace stays usable.
- **Self-host data stays local.** Self-host users, documents, office data, and AI credentials are never sent to the Cloud control plane. Cloud telemetry is aggregate and redacted only; Self-host sends none.
- **Official Cloud has no local SuperAdmin.** Identity, Team membership, roles, subscription, entitlement, billing, and AI configuration come from the control plane; the runtime keeps only the minimum local mapping.
- **Public MCP** is Web-only and read-only, limited to explicitly allowed Personal or Team documents.
- **Separate secrets.** Instance-license and Cloud-user tokens use separate audiences, signing keys, and session paths. Webhooks stay signed, replay-protected, and idempotent.
- **Preserve installed data.** Migrations are additive and idempotent; never reset, truncate, or rebuild user data in startup code.

## State Management

- **WorkspaceContext**: global state (auth, documents, active IDs, XYFlow state, undo/redo, panels, theme). Single provider.
- **AIActionContext**: AI assistant actions, `selectionText`, `registerContentHandler`/`applyContent` for `replace`/`append` strategies.
- **useAuth**: Context-based hook (`AuthProvider` wraps app). Shared state — `setUser` exposed for immediate sync after account update. No second API round-trip.

## Key Patterns

### AI → Content Application Flow

```
AIChatPanel → registerContentHandler → applyContent(content, strategy)
  → active view handler (NotesView, ERDView, FlowchartView)
  → DiffPreviewModal (for Notes) or inline diff dialog
  → User confirms → marked.parse → DOMPurify → save
```

Safeguards: `confirmLockRef` prevents double-click, `originalContent` snapshot captured when modal opens (not live state), error keeps modal open. No streaming apply.

### Save Chain (Notes)
```
Editor onUpdate → handleNoteChange (debounced 800ms)
  → saveNote → setNotes (immediate state sync) → IndexedDB (800ms) + cloud sync (1600ms)
```

`saveNote` calls `setNotes` directly — redundant with debounced handler but harmless.

### Save Chain (Drawings, BUG-184)
```
Excalidraw onChange → useDrawingReports (at the end of a stroke, every 500 ms during one, on close)
  → handleDrawingChange → drawingsRef (the newest content, synchronous) → one timer, one running save (at least every 3s)
```

- Never save content captured earlier: `useDrawingChangeHandler` reads the newest file from `drawingsRef` when a save starts, and what is drawn during a save waits for the next one. The workspace counts as saving until nothing waits.
- Never push the canvas's own content back with `updateScene`: it replaces everything on the canvas, a stroke in progress included. `useDrawingReports` pushes only content that came from elsewhere, compared with `drawingContentKey`, because the server signs image URLs again on every load.
- A silent `selectDrawing` keeps newer strokes unless the file was really replaced (`reloadedDrawingData`), such as by Restore version. Kept strokes stay based on the version they were drawn on: then `selectDrawing` calls neither `showServer` nor `showDraft`, or the save would overwrite a teammate's newer version (BUG-185).

### Which version a save is based on (BUG-185)
A save must send the version of the content its own editor shows, or the server cannot refuse an edit that would overwrite someone else's. Each `WorkspaceProvider` (the page, every split-view pane, every tab) has its own `ShownDocuments` (`src/lib/shown-documents.ts`).
- A loader calls `showServer` or `showDraft` only for content it really puts on screen. Reading a file for anything else, or dropping a late answer, must not call them.
- Save drafts of an open file with `shown.save(...)`, not `localPersistence.saveDraft(...)`: the draft then keeps its `base_version`, and an edit made during an upload continues from the uploaded version (`src/lib/draft-lineage.ts`).
- The version cache in localStorage (`diagram_versions`) is shared by all tabs and moves on every read. It only stands in for drafts without a base, and records this browser's own renames.

### A file that cannot be loaded (BUG-202, BUG-204, BUG-227)
- Read a file with `loadFile` (`src/lib/file-load.ts`). A failure is never an empty file: an empty canvas that can be edited is saved over the real one. When opening fails, no file is active, `<kind>LoadFailure` in the workspace says why, and the route shows `FileLoadFailed` with "Try again", or "not found" for a 404 and a file in the Trash.
- A draft that was not sent yet still opens, for a Drawing, a Flowchart and a listed Note. An ERD shows the message and keeps its draft: the draft has no name, Project or role, so it opens when the file loads.
- A silent reload that fails changes nothing on screen and sets no failure. Only the load of the file opened last may end `isItemLoading` or change the active file; a late answer for a file that was left does neither.
- `FileWorkspace` keeps the same elements around the route whether or not a file is open. Another element tree would mount the route again each time a load closes the file, and the new route would load it again without end.
- `handleFlowchartChange` ignores the canvas while the flowchart's `data` is `undefined`: the canvas also reports itself before the file is loaded.
- A DB Client is not in the workspace: `DbClientEditorRoute` loads it and keeps its own failure, and `AppLayout` loads a second copy for the AI Assistant. "Try again" has to load both. After a change of user a failed load closes the DB Client, because what is on screen gives no access.

### A save that fails (BUG-200)
- **The browser refuses to store an edit** (full storage, for example): the edit is only in this tab. Every save of a file goes through `failedSaves.run` (`src/lib/failed-saves.ts`) in `WorkspaceProvider`, which shows one red message per file, tries again after 5 s, 10 s and then every 30 s, and warns before the tab closes. A save function answers `false` or throws when it failed; never sync, broadcast, cache or clear `waiting` after such an answer. Only the newest save of a file counts.
- **Leaving a file**: `flushPendingSaves` throws an `UnsavedChangesError` while an edit is not stored. Wrap it in `savedBeforeLeaving` and stop when that is false; the message is already on screen, so show no other one. Links and Back wait in `attachSaveGuard` (`src/hooks/useLeaveGuard.ts`). Content that has to disappear at once, such as a revoked Team, uses `leaveWithoutSaving`.
- **Reloading**: a refresh does not replace a file with a failed save. Load latest and Restore version do, inside `failedSaves.holdDuring`, so that no try writes the old edit over the new content. `showServer` and `showDraft` drop the failed save, because the edit is no longer on screen.
- **Deleting**: each `delete*` of the four file types answers `true` only when the file is in the Trash, for a Guest too. `failedSaves.deleteFile` then drops its failed save. Without that the page of a deleted file cannot be left, and a try during the delete takes a Guest file out of the Trash.
- **The server does not take a draft**: it is safe in the browser, so there is no red message and nothing is kept open. "Sync Failed" stays in the header, and one timer for the page and its panes (`src/lib/draft-uploads.ts`) sends it again every 30 s. Drafts refused with a 4xx other than 408 and 429 wait for an edit, a click or a reload. A 409 keeps its own flow (DATA-004).
- When an upload worked but `markSynced` failed, `noteUnmarkedUpload` remembers the new version. Without it the next upload has the old base, and the server reports the user's own upload as someone else's.

### A save whose answer got lost (BUG-208)
- The server stored the save, but the browser never heard so and sends the draft again with the old `expectedVersion`. Every upload therefore has a `saveId` (`uploadId` in `src/lib/draft-uploads.ts`): `series` is this browser plus the draft's `chain`, `at` is the draft's `updated_at`. The four files keep the last one in `last_save`, and `compareWithLastSave` (`server/lib/last-save.ts`) tells the user's own save from someone else's: the same save counts as stored, a newer one of the same series goes on top of it, and everything else stays a 409.
- `last_save` repeats the version it was written with, so any write that raises `version` without knowing the column (rename, Restore version, MCP, an older server) makes it out of date, and the next save is a conflict again. A write that raises `version` never has to clear it; a write that changes content must raise `version`.
- After Restore or Import Database `raiseFileVersions` (`server/lib/restore-versions.ts`) gives every file that changed a version that no browser has seen (BUG-213). Without it, a refused draft would be accepted once new saves reach the version it is based on. Until that is done a file can have an older version than the one on screen. Its `last_save` may still be of the same series, but a save based on a newer version than the stored one is always a 409, so pass the base to `compareWithLastSave`. The page keeps showing the files from before the Restore, so the Reload button of its message stays until it is used.
- A new save path uses `writeOnVersion` (`server/lib/versioned-write.ts`) and writes `lastSave(...)` in the same statement as the version. An ERD is written in several steps: until the last one the column says when the newest step began, and a save of the same series gets a 503, which the browser sends again. After 60 s without a step the save goes on top, and a save that failed gives way at once (it leaves the time 0).
- An ERD save may still be running when another one takes its version over. Every write after the claim therefore goes through `writeStep` (`save-service.ts`, `save-tables.ts`): one transaction whose first statement renews the claim on that version. If the claim is gone, the step writes nothing and the save ends with a 503, or with a 409 when the newer version is someone else's, never as saved. A check outside that transaction leaves a gap. The claim has its own transaction because SQLite has one connection: without it, the claim lands in the middle of the other save's step. Do not put the whole save in one transaction either: on SQLite, what other requests write meanwhile becomes part of it and is rolled back with it.
- `server/lib/prisma.ts` omits the column from every result, so it never reaches a client. Select it with `versionAndLastSave()`. The discontinued Supabase schema does not have it.

### Loading an open Note or Flowchart again (BUG-191)
- **Refresh, role change, focus sync** (`refreshActiveDocument`, `silent`): an edit made before or during the load stays on screen and is saved. **Load latest and Restore version** (`replaceActiveDocument`) show the server's version and drop the edit; when that version cannot be loaded, nothing changes and the user can try again.
- When an edit stays on screen, the loader calls neither `showServer` nor `showDraft`, so the server still refuses the edit when someone else saved (BUG-185, above). `shown.versionsAhead()` tells a newer answer from one that is older than this editor's own last save.
- `OpenFileEdits` (`src/lib/open-file-edits.ts`) is the state the autosave, the loader and Load latest share. Do not put `isRefreshing` back in the save timers: it is the value from the render that made the edit.
- While `waiting` names a file, a refresh keeps its content. Whatever stops the timer of an edit has to save that edit first and then clear `waiting`, unless a newer edit took its place. `flushPendingSaves` does so for the waiting Flowchart on every page, because the route can change before the file is left, and for the Note with `saveNoteNow`: until its timer fires, only the timer has the new text.
- Undo never goes back past a version that replaced what is on screen, or the auto-save stores the old content again (BUG-207). A loader that shows content from elsewhere puts it in `OpenFileEdits.loaded`; the editor empties its history only when it replaces its own content with exactly that. Own saves that come back, the same version loaded again, an edit that a refresh keeps, and changes of the AI Assistant stay undoable. In a Note, `addToHistory: false` is not enough: use `clearUndoHistory` (`src/lib/tiptap/undo-history.ts`).
- Drop an uploaded draft of an open file with `shown.dropUploaded(...)`, not `localPersistence.deleteDraft(...)`: the next edit is then based on the uploaded version, not on the one before it, and the server does not refuse it.
- Load latest is answered by the mounted editor route (`useLoadLatestRequests`), because in split view the workspace behind the panes has the same file open.

### Cross-Feature Session Scoping
**Architecture decision**: Use `project_id` on `ai_chat_sessions` as truth source, **not** `referenced_file_info` (JSONB). `referenced_file_info` is a cache that goes stale — files deleted/moved invalidate references. With `project_id`, dynamic queries of all files per project run on every `sendMessage()` — always fresh, zero maintenance.

Server `/sessions` GET — three-tier query:
- `project_id` + `entity_uid` → OR: `project_id=X OR (project_id IS NULL AND entity_type=Y AND entity_uid=Z)`
- `project_id` only → `project_id=X`
- `entity_uid` only → orphan sessions for that file
- No params → `[]` (was `project_id IS NULL` — leaked across files)

**Dynamic `project_id` sync**: Every `sendMessage` reads `projectIdRef.current`, compares with `currentSession.project_id`. If different → updates DB + syncs local state. Uses ref not state because `sendMessage` is memoized with limited deps — ref breaks the dependency chain.

### AI Chat @Mentions
User types `@` in ChatInput → dropdown filters files from same project. Content resolution: Note from state/Supabase, Flowchart from `fc.data`, Diagram title-only, Drawing from `dw.data`. Truncated 2000 chars, HTML stripped. `@FileName` preserved in DB.

### Content-Aware Action Buttons
- Notes view: always shows Replace/Append, plus Database/Flowchart/Notes buttons when content detected
- ERD view: shows Append for DBML, SQL and the column changes of Edit Columns (`hasColumnMutations`); Replace hidden. The answer itself picks the action, not the last picked tool, and a table that the answer names needs no selection (BUG-179)
- Flowchart view: shows Replace/Append only for JSON
- Notes button always visible across ALL views — opens `NoteFromTextDialog`
- AI instructed to say "click the Database button" not "Append/Replace" for SQL content

### AI Action Modes (Radio Pills + Hidden System Prompt)
Radio toggle pills in ChatInput (one active at a time). System prompt stored in background — user only sees own instruction. On send: `{userText}\n\n---SYSTEM_PROMPT---\n{systemPrompt}`. `activeActionId` cleared after send.

### Context Prominence
Entity context + selection text injected as **prefix of user message** (not system message). Fine-tuned models give lower weight to system messages.

## Theme System

State in WorkspaceContext: `theme` (`'light'|'dark'|'system'`), `resolvedTheme` (`'light'|'dark'`). localStorage key `erd-builder-theme`. Class `dark` toggled on `<html>` + `<body>`.

```
Theme selector → setTheme() → localStorage → update DOM class
  → resolvedTheme derived from prefers-color-scheme media query
  → passed as prop to: Excalidraw (theme), ReactFlow (colorMode), all canvases
```

Accent, font and Reduce effects (ERD-014.17) are next to it in `src/lib/appearance.ts`, as attributes on `<html>`; the script in `index.html` sets them and the theme before the first paint. All are chosen with the Appearance button in the top bar. See `docs/agents/ui.md`.

CSS variables from shadcn (`var(--popover)`, `var(--popover-foreground)`) used in JS style objects for React Flow edge labels.

**Edge colors**: `defaultEdgeOptions` and `onConnect` use CSS variables for stroke/markerEnd color — theme-aware. `memoizedEdges` overrides both `markerEnd` AND `markerStart` when selected (fixes misalignment).

## UUID vs Numeric ID (Delete/Restore)

**Critical bug pattern**: All document types have dual ID fields (`id` numeric + `uid` UUID). `delete*`/`restore*` functions must use **dual-field matching**: `ref.find(d => String(d.id) === String(uid) || String(d.uid) === String(uid))`. Old pattern `d.uid ?? d.id` failed when `uid` existed but caller passed numeric id.

**ERD create/save chain fix**: `createDiagram` sends `crypto.randomUUID()` as `uid`. `selectDiagram` uses `urlIdentifier` (UUID-preferring). Server save accepts numeric IDs + backfills `uid`. Server create persists `uid` from client.

## Guest Mode

- `isGuest = true`, data from IndexedDB, no API calls.
- **Critical pattern**: every guest early return MUST call `setIsLoading(false)`.
- `isGuestCheck()` reads from ref + `sessionStorage.getItem('auth_mode') === 'guest'` (synchronous, catches race before React state propagates).
- Applied in: `useDiagrams`, `useNotes`, `useFlowcharts`, `useDrawings`, `useProjects`, `useTrash`, `useAIChat`, `useSyncService`.
- AI Chat functional in Guest — in-memory sessions, proxy flow via server.
- Guest data export/import via IndexedDB `.json` file + `POST /api/guest/import` (NDJSON streaming, batched transactions).
- **Look files up in IndexedDB, not in the lists (ERD-012.1).** `notes`, `flowcharts` and `diagrams` only hold what was opened or created since the page loaded, so after a reload they are empty. Use `src/lib/guest-files.ts`: `findGuestFile` (by `id` or `uid`), `listGuestProjectFiles`, `loadGuestDashboard`, `searchGuestFiles`, `deleteGuestProjectFiles`.
- Every guest save writes the file itself, so when a guest file is opened the saved file wins over an older draft.
- Guests cannot upload: `storeNoteImage` (`src/lib/note-image.ts`) keeps a note image inside the note as a data URL, and Excalidraw keeps its images in the drawing.
- Do not mount anything that polls or calls a signed-in API for a guest (`McpApprovalPrompt`, `useFileChanges`, Project summaries).

### Playground (ERD-012.1)
- `PLAYGROUND_MODE=true` runs the public demo without login: every visitor is a guest, there is no AI, and the server opens no database. `isPlaygroundMode()` in `server/lib/config.ts` is the only check. It stays off, with one warning in the log, when `AUTH_MODE=sso`, `DATABASE_URL`, `SUPABASE_URL`/`VITE_SUPABASE_URL` or a Desktop/CLI install is present, so it can never replace a real login.
- `isDesktopMode()` is also true there, because `DATABASE_URL` is empty. `getInstallMode()` answers `vercel` or `web`, never `desktop`.
- The browser learns the mode from `/api/me`, its first request, and goes straight to guest. Never pass through `isAuthenticated: false`: that flashes the login page and sends a deep link to the Dashboard. `useAuth().isPlayground` hides Log out, the account name and AI, and shows `PlaygroundBanner`.
- `api/ai-proxy.ts` is a separate Vercel function that does not go through Express, so it has its own `PLAYGROUND_MODE` check.

## ERD Architecture

### Key Rules
- **1 FK = max 1 PK**: one FK column can only point to one PK. Multiple FKs in same table → different tables allowed.
- **Linked column types (BUG-178)**: `canRelateTypes` (`src/lib/relation-types.ts`) is the only rule for which types a relationship can link; the canvas, the DBML reader, the DBML linter and the Laravel reader all ask it. Types of one family match (integers, text, `DECIMAL`/`NUMERIC`, `DATETIME`/`TIMESTAMP`, two enums) and lengths do not count; any other type matches only itself. `TINYINT` is no integer here because DBML and SQL read it as `BOOLEAN`. An import may link types the rule refuses, so an edit removes a relationship only when it makes matching types stop matching, and moving an end on the same column asks nothing.
- **Edge dedup**: canonical relation key from both endpoints sorted before comparison. Name-based fallback for stale IDs.
- **Edge handle self-heal**: after flip (drag PK→FK), recomputes suffix matching side position. Detects impossible suffix pairs (source+target) and rewrites.
- **4 handles per column**: `-target` (left), `-source-l` (left), `-source` (right), `-target-r` (right).
- **Deleted columns (BUG-171)**: a constraint or index that uses a deleted column goes as a whole, never onto the columns that are left, because a narrower unique rule refuses valid rows. Code that takes a column out of a table also takes its `constraints` and `indexes` from `fitTableDetails` (`src/lib/table-details.ts`). Every export does the same for ERDs that older versions saved with the id of a deleted column. Only a primary key stays, on the columns still marked as the key.
- **Laravel migrations (BUG-172, BUG-177)**: `laravelMigrationsToDBML` never runs the PHP. `laravel-php.ts` reads calls, closures and plain values from its text, `laravel-blueprint.ts` and `laravel-columns.ts` apply each `$table` call to the table model in `laravel-tables.ts`, and `laravel-dbml.ts` writes the DBML. A call that drops or renames something must also change the indexes and foreign keys; a dropped column follows the rule above. The migration's own methods are written out where `up()` calls them, and of an `if … else` or `match` only the last branch that changes the tables is read. One index or foreign key on an unknown column or table, or a foreign key between types that `canRelateTypes` refuses, makes the whole schema unreadable, so `leaveOutUnknown` leaves those out with a warning. Any warning fails `erdbpro schema check --fail-on-warnings`, so warn only when the result may differ from what the migrations do.

### Drag Performance
- `styledNodes`/`styledEdges` preserve references — only create new objects for nodes whose selected state changed.
- Filter `type: 'select'` changes before forwarding to React Flow.
- `defaultEdgeOptions` memoized.
- Edge routing (BUG-040): while an endpoint table is dragging, `ERDRoutedEdge` uses `routeErdEdgeWhileDragging` (direct, then boundary lane, then the plain route that may cross a table). It skips the A* grid search and never uses the outside lane (SH-004). The drop flips `dragging` and routes fully with `routeErdEdge`. Measure with `npm run bench:erd-routing`.
- Table overlap (BUG-043): `constrainTableChanges` ignores position changes with `dragging: true`, so a dragged table follows the cursor over other tables; React Flow's final `dragging: false` change (sent before `onNodeDragStop`) separates it, so the saved position is the separated one. It covers `ERDView`, `NotesCompanionPane` and `constrainDbClientChanges`. Do not take a history snapshot on drop: the only one is in `handleNodeDragStartLocal`, so Undo restores the pre-drag positions in one step.
- Drop position (BUG-071): `separateMovedTables` takes the best straight shift first, then tries diagonal combinations of the same x and y offsets that are closer, searching by |x| then |y| without sorting every pair. The result is the nearest free spot (never farther than a straight shift; a tie keeps the straight one) and other tables never move. `separateTables` calls it per table on import and size changes; check `npm run bench:erd-separation` after changing it.

### Schema Diff & Merge
- `computeSchemaDiff` matches tables by name (lowercase). Diff overlay on canvas with green/amber/red borders.
- Merge panel: approve/reject per table. `handleApplyMerge` explicitly calls `saveDiagram` + `triggerDebouncedSync` after merge.
- `isDiffMode` flag blocks all editing (double-click, dropdown, delete) during diff review.

### Import SQL (BUG-144)
- Path: `sql-lexer.ts` (tokens) → `sql-clauses.ts` (columns, constraints, indexes) → `sqlParser.ts` (`parseSqlDdl`, `parseSQLToERD`) → `sql-metadata.ts` (checks, indexes, comments and relations in the shapes `dbmlToERD` writes). `dbmlToERD`, Generate ERD, the Repository preview and MCP use the same parser, so these files import each other by relative paths ending in `.js`.
- Never cut comments or split statements with a regex before `tokenizeSql`: `#`, `--` and `;` inside quotes are text, and a full dump has rows with any text in them.
- A unique constraint or index on one column ticks `is_unique`. It stays as an index too only when somebody chose its name (`isAutomaticUniqueName`); the SQL export then writes that index instead of `UNIQUE` on the column.
- Review step (`mergeSQLTables`): the SQL wins for every column it lists. Checks, indexes and comments are added, or replaced by name, and nothing is deleted except the key or unique entry of a column that lost that mark. A difference is whatever makes the review texts differ, so add a new column property to `describeColumn` as well. Without a difference `importSQLTables` adds only the new tables, or a copy of every table when none is new.
- PostgreSQL and MySQL read `\'` differently. `isPostgres` looks for a mark outside comments and texts, then for the reading that closes every text; never search the raw SQL for one.
- What the import keeps, the SQL export has to be able to create. The import leaves out sequence defaults, array defaults and casts to types of the schema (`sql-casts.ts`). The export (`sql-table-metadata.ts`) gives MySQL a key prefix on TEXT and long VARCHAR columns, a default in parentheses on TEXT and doubled backslashes in a comment, writes no default on an automatic primary key, and puts the table in front of a name the target database allows only once.
- Otherwise `DEFAULT` and `CHECK` text stays as written; nothing translates it between PostgreSQL and MySQL. Only the quoted column names in a `CHECK` are rewritten, always with `replaceQuotedNames`: a regex also changes the same name inside a text. Not imported: expression, FULLTEXT and SPATIAL indexes, index conditions and prefix lengths, the name of a composite foreign key, the precision of a time, the time zone of `timestamp with time zone` (`TIMESTAMPTZ` is known only to the PostgreSQL export; the others would write it as is or as a string).

### Panel, toolbar and zoom (ERD-004, ERD-014.3)
- All of them belong to one ERD pane and live in its `ERDView` state, so split panes keep their own; they render inside the pane's `ReactFlowProvider` and move the camera with `useERDCanvasFocus()` directly.
- **One panel** (`ERDPanel`, its content `ERDPanelContent`) shows the list of tables and relationships, the editor of a table (`ERDTablePopover` around `PropertiesPanel`) or the editor of a relationship (`RelationshipEditor`). `useERDPanels` decides which. Every change of the content goes through its `show`, and nothing is active when a file opens. `editTable` also closes the AI Assistant, which covers the panel; `openTable` does not. ⇧⌘F opens the list with the cursor in its search.
- **Its place** comes from `useERDPanelPlace` and `panelSide` (`src/lib/erd-panel-geometry.ts`): beside the canvas, below it when the area of the file is narrower than 900 px (1100 px in split view), or a sheet on a phone. Only classes and sizes change with the place. Never give the panel another parent or key per place: a field would lose its focus and the text that is being typed (BUG-188).
- A click on a table opens its editor and a click on a relationship line opens that one. In a file that cannot be changed they only point at it: the tables get the `erd-node-focus` ring and the lines `edge-animated-active`; every other table stays solid (the owner asked for no dimming). `AppLayout`'s `RelationshipPropertiesModal` opens only for a read-only or production-database diagram; a DB Client view opens its own modal from `DbClientEditorRoute` (BUG-128).
- Tables on the canvas reach the panel through `useERDTableActions()` and learn their open column through `useActiveColumns()` (`src/contexts/ERDPanelContext.ts`). Both are stable, so opening a column renders one table and not all of them.
- **Zoom** (`useERDFit`, `src/lib/erd-fit.ts`): every table is in sight when a file opens, after Auto Layout and after Fit View, also when the canvas gets another width, until the user moves or zooms the canvas. From then on the view is theirs: it is remembered for the next visit (`lastView`), and Fit View forgets it. A DB Client diagram has one saved view instead, and Fit View saves its own there. A view that the app sets itself does not count as a move. Taking the user to a table or a comment does count (`userMoved`), or the next fit would undo it. A phone opens with one readable table (`openingViewport`) and keeps that view until Fit View.
- **Connection points** show only in the row that is pointed at. Hide them with their opacity, because React Flow measures them, and give `Handle` the `isConnectable` of its node: without it a file that cannot be changed shows them too.
- `tableSize` (`src/lib/erd-geometry.ts`) estimates a table that is not drawn yet; it has to follow the sizes in `EntityNode` (220 to 320 px wide, a header of 38 px, rows of 30 px).
- **Open table editor (BUG-174)**: `PropertiesPanel` edits its own copy of the table, held by `useEditingEntity`. When the table changes outside the editor (Undo, Redo, a reload, Import SQL), the copy follows it and keeps only the edits that are not sent yet; `rebaseTable` (`src/lib/table-rebase.ts`) moves them onto the new version field by field. Send an edit with the hook's `syncWithParent`, which puts it on the latest version of the table and sends nothing for a field that was left unchanged. It also checks the new names in every edit: a column name that another column has (BUG-175) and a table name that another table on this canvas has (BUG-176) never go out, and the column or the table gets its name on the canvas back (`src/lib/column-names.ts`, `src/lib/table-names.ts`). `handleEntityUpdate` checks the table name again against the canvas of the file that the edit was made in, because React Flow may be empty or hold the next file by then: the old name stays and the other edits are saved. A refused name is not a failed save, so it never returns false and never keeps the file open.
- **Text that is still being typed in the table editor (BUG-188)**: leaving a field in any way is the same as a click outside it. A field that is removed (Esc, Back, Ctrl+Shift+F, another column or table, a closed panel) gets no `onBlur`, so a text field shows its text with `typeText` of `useEditingEntity`, never with `setEditingEntity`. That puts the edit in the same `waitingTableEditRef`, so everything that sends a waiting edit (BUG-183, below) also sends typed text, and closing the page asks first. `left` is what the field's `onBlur` makes of the text; keep the two equal. Nothing goes out while typing, so call `flushPendingSaves` only when the user leaves something. An emptied name goes back to the name on the canvas (`takeBackEmptyNames`), except after a real `onBlur`. A hidden tab is not left, because the user can come back and go on typing: it calls the ref with `keepsTyping`, which saves the text without changing the field and leaves a name that cannot be used waiting, without a message. A field outside a table, such as the name of a constraint, does the same with `useWaitingText`. The message about a refused name has "Edit again", which opens the field with the typed name in it (`refusedName`).
- **Edit that waits in the table editor (BUG-183)**: an edit made with a button is sent after 300 ms, and until then neither the canvas nor the auto-save knows about it. `waitingTableEditRef` (`src/hooks/useWaitingTableEdit.ts`) holds it. `flushPendingSaves`, a hidden tab, a change of file or view, and closing the editor send it at once; until the browser has stored it, closing the page asks first, and `flushPendingSaves` waits for a save that already runs. `handleEntityUpdate` then saves it to the file it was made in, even when the next file is already rendered: a handler that can run late compares its own `activeDiagramId` with `openCanvasRef`, never writes to the canvas of another file, and skips a table that is gone. An empty canvas is never saved while its file loads.
- **Edit that waits for the auto-save (BUG-199)**: the canvas is saved 800 ms after the last edit, and a change of file or view cancels that timer. `useAutoSave` then saves the edit to its own file, with the canvas of the last commit, also when a link or Back changes the route without `flushPendingSaves`. Keep that save in the clean-up of a `useLayoutEffect`: it has to start before the table editor sends its waiting click, because the save that starts last wins. React can show the next page before it has rendered a click that was already saved; `sentCanvasRef` holds that newer canvas, and an immediate save outside `handleEntityUpdate` that must survive this sets it too. It is cleared as soon as the nodes or the edges are rendered: an older canvas in it would be saved over a newer relationship. It is skipped when the user has signed out, because the draft would have no owner.
- **DBML drawer** (`ERDDBMLDrawer`): the full editable schema at the bottom of the canvas, height resizable (20–85 %), mounted while closed so an unapplied draft survives.
- **Link tables (ERD-014.18)**: two clicks make a foreign key. `planLink` (`src/lib/link-tables.ts`) decides what the second click does, `applyLink` does it, and both follow the same rules as a dragged line (`canRelateTypes`, one FK to one PK, the same handles and constraint name), so the two ways store the same relationship. A column that fits is used, a second link to the same table asks for a name first, and the main table needs exactly one primary key column. Column and relationship are one change with one history snapshot. Singular names come from `singularTableName` (`src/lib/table-names-singular.ts`), not from `singularize` of the Laravel export.
- **DBML text belongs to the user**: after a canvas change, write saved DBML only through `syncDBMLWithCanvas(text, nodes, edges)` (`src/lib/dbml-canvas-sync.ts`), never with plain `erdToDBML()`. It writes only the changed lines again, keeps comments and blocks the canvas does not hold (`TableGroup`, `Project`), and gives the earlier text back after Undo. It never throws, so its text cannot stop a save: what it cannot update is generated from the canvas.
- **DBML text after a load (BUG-152)**: the next canvas save starts from the text in `useDiagrams` (`dbmlSourceRef`), because the list of files can hold an older one. Whatever replaces the canvas also replaces that text: `useERDSession` gives the loaded content to `showDbmlSource`, with the text of the draft when it shows a draft that is not uploaded yet. Text that is still being typed in the drawer stays.
- **Index with an expression (BUG-173)**: a DBML line such as ``(email, `lower(status)`)`` is in the text only, never on the canvas or in an export, because an index there has only columns and would be a stricter rule on the ones that are left. `carryExpressionIndexes` (`src/lib/dbml-expression-indexes.ts`) keeps the line when its table is written again. Older versions saved the index on the columns that were left, so every reader of a stored canvas passes it through `withoutNarrowedIndexes`.
- Relationship rows put the FK side first using the `is_pk` rule from `onConnect` (`src/lib/erd-relationship-list.ts`). Canvas-drawn edges are not normalized, so `edge.source` can be the PK.
- The app-wide right panel (`rightPanelMode`: AI Chat, History, Repository) is an overlay drawer below the header; it no longer narrows the panes or collapses the sidebar. AI Chat opens from the "Assistant" toggle at the end of `MainHeader`, on a phone from the menu of the file, or Cmd/Ctrl+J (no floating button); `AIChatPanel` has its own close button.
- **Schema preview bar beside the right panel (BUG-210)**: the panel floats over the panes, so `SchemaDiffOverlay` ends where the panel starts, with `useRightPanelInset` (`src/hooks/useRightPanelInset.ts`). It measures its own pane, because in split view the panel does not reach every pane, and reads the panel's `offsetLeft`, because the rectangle on screen still moves while the panel slides in. A bar without room for one line wraps; never let it scroll sideways, or its last button is out of sight. When the panel leaves less than `REVIEW_BAR_MIN_WIDTH`, as on a phone, the bar keeps the whole pane.

## Flowchart Architecture

### Panel and edits (ERD-014.8)
- `FlowchartView` only puts the parts together. `useFlowchartContent` loads and saves the canvas and holds its Undo history, `useFlowchartEdits` has every edit that is not a drag, `useFlowchartPanels` says what the panel shows.
- An edit goes through `content.apply`: one step of Undo, and saved at once from the refs. The editor in the panel sends text that is still being typed while the file closes, when nothing renders anymore. That text waits in `waitingTableEditRef`, as in the table editor (BUG-188). `handleFlowchartChange` puts the edit in `flowchartsRef` at once for the same reason.
- React Flow's `selected` is only for symbols marked with Shift+drag or Move group. The symbol in the panel has `_isOpen` in the data that is drawn, or dragging another symbol would move it too. Data that starts with `_` is added by `useStyledFlowchart` and never saved.

### Section/Group Feature
- Start nodes have "Group Title" — stored as `section` in node data.
- `groupId` auto-generated (`grp_quickstart`). AI context groups symbols by section via BFS from Start.
- Delete group and Move group take every symbol that can be reached from the ones with the title (`groupMembers`).

### AI Content
- `MAX_AI_NODES = 60`, `MAX_AI_EDGES = 120` — hard limits.
- Fast-path: if AI provides positions, skip Sugiyama layout.
- Stable IDs via `hashStr(JSON.stringify(parsed))` — identical AI response → identical IDs.
- `applyInsertBetween`: sourceGroupId > sourceIndex > sourceLabel priority.
- Preview modal shows GitHub-style diff before confirm.

### Drag Performance
- Position changes NOT blocked during drag (matched ERD pattern). Only filter `select` changes.
- `setActionContextData` debounced 500ms during drag — prevents heavy syntax highlighting re-renders.
- `useStyledFlowchart` keeps the drawn object of every symbol that did not change, so a drag makes a new one only for the symbol that moves.

## DB Mode Detection

| Mode | Detection | Auth | IDs | Schema |
|------|-----------|------|-----|--------|
| Pure PostgreSQL (main) | `postgresql://` + no `SUPABASE_URL` | Local | Int | `schema.pg.prisma` |
| Official Cloud | Pure PostgreSQL + `AUTH_MODE=sso` | SSO; local password routes disabled | Int | `schema.pg.prisma` |
| Desktop/SQLite (and CLI) | `file:` or `.db` in URL, install mode `desktop`/`cli` | Local (desktop-auth), automatic sign-in, user is admin | Int | `schema.sqlite.prisma` |
| Docker/SQLite | `file:` URL + `ERD_INSTALL_MODE=docker` (set in `Dockerfile`) | Local password, first-run admin setup, per-user SuperAdmin | Int | `schema.sqlite.prisma` |
| Supabase (discontinued) | `postgresql://` + `SUPABASE_URL` | Supabase JWT | BigInt | `schema.prisma` |

Detection: `isDesktopMode()`, `isLocalPostgres()`, `useLocalAuth()`, `isDesktopInstall()`. Supabase auth via `supabase.auth.getUser(token)`. `isDesktopMode()` only says the database is SQLite; automatic sign-in, admin for every user and other single-user allowances use `isDesktopInstall()` (BUG-104).

Local web development uses `npm run dev:pg:local` and `npm run test:pg`. `DB_VARIANT` defaults to `pg`; `npm run dev` and `npm run dev:api` generate the PostgreSQL client without pushing the schema. `postinstall` generates the legacy Supabase client first (kept for Supabase deployments that build with `npm install`), then the PostgreSQL client, so `@prisma/client` types follow `schema.pg.prisma`.

### Prisma 7 Migration
- Driver adapters mandatory (`@prisma/adapter-pg`, `@prisma/adapter-better-sqlite3`)
- `prisma.config.ts` with env-based schema switching via `DB_VARIANT`
- `datasource.url` removed from schema files
- Cache stale after schema switch → `rm -rf node_modules/.prisma/client` before regenerate (in all dev scripts)

### CLI/Installed SQLite Updates
- CLI uses the same `src/` frontend and `server/` bundle as Desktop; `npm run build:cli` assembles generated `cli/dist`, `cli/dist-server`, and copies the authoritative `prisma/schema.sqlite.prisma` plus `schema.sql`.
- `isDesktopMode()` includes CLI because its `DATABASE_URL` is `file:`. New system tables are owned by the selected Prisma schema and versioned migration; `server/lib/startup-migration.ts` may contain only additive columns or data-preserving legacy compatibility, never the table definition itself.
- Keep `cli/prisma/schema.sqlite.prisma`, `cli/prisma/schema.sql`, and `scripts/schema.sql` refreshed from the build after schema changes. Generated `cli/dist*` folders are excluded from TypeScript checks.

### Security (Phase 1-4)
- CORS allowlist via `CORS_ORIGINS` env var
- In Desktop and CLI, `onlyOwnPages` (`server/lib/own-pages.ts`, BUG-218) runs before every route and accepts the app's own page: the Desktop window (`tauri://localhost`, on Windows `http://tauri.localhost`), the server's own `localhost`/`127.0.0.1` address, and `CORS_ORIGINS`. Keep it first, and add a path to its `Sec-Fetch-Site` exception only when the Desktop window loads it without an `Origin` (an `<img>`). Programs without an `Origin` (curl, the CLI) stay allowed. If `useHttpsScheme` in `tauri.conf.json` changes, the Windows address changes too.
- Rate limiting: global 200/min, auth 10/min, AI proxy 30/min, upload 20/min
- Zod validation on critical endpoints
- Helmet middleware
- AI proxy returns 502 (not pass-through 401) — prevents auth:unauthorized dispatch
- API keys masked as `'***'` in GET/POST responses
- `err.message` never leaked to client; generic error messages only
- Frontend Supabase client fully removed — all calls via `apiFetch` → Express → Prisma

### Notifications (NOT-001)
- One `notifications` row per recipient. Producers call `createNotifications()` (`server/lib/notifications.ts`) after the main mutation commits, with metadata only, never message or document content. Event, scope and feature types are allowlists; a repeated `sourceEventId` for the same recipient is skipped, and an actor never notifies themselves.
- `link` must be an app-relative path such as `/diagrams/<uid>?thread=<id>`; anything else is dropped. A link is never proof of access: the target route re-authorizes.
- `GET /api/notifications` lists the session user's rows across every workspace. Items from a Team the user can no longer open keep only the Team name and event type. The read endpoints answer the generic not-found for another user's id.
- The daily storage maintenance deletes read rows after `NOTIFICATION_READ_RETENTION_DAYS` (90) and every row after `NOTIFICATION_RETENTION_DAYS` (180). Desktop and CLI hide the bell.
- `AppLayout` passes the bell (`NotificationBell`, NOT-001.2) to the sidebar, and on a phone to `MainHeader`. It refetches on focus, visibility and its own live channel (NOT-001.5), never on a timer. Payload keys arrive in snake_case like every other API key.
- `discussion.reply` (NOT-001.3, `server/routes/diagrams/discussion-notifications.ts`) notifies the thread creator and earlier authors who are still active Team members. Its `?thread=<id>` link opens the thread in the panel of the file in the URL path, which then drops the parameter.
- `comment.created` (NOT-001.4, same module) covers a new comment and a comment reply. It notifies the thread creator, earlier authors and the file's creator who are still active Team members, and its payload names the node, never the comment. Its `?comment=<id>` link opens the Comments tab, loads the thread to learn its node and opens it like a marker click: ERD tables and relationships and Flowchart symbols are centred (`erd-discussion-anchor-selected`, `flowchart-comment-anchor-selected`); a deleted node, a Note block or a Drawing element only opens the thread. A thread the user cannot load shows "This comment is no longer available."
- Producers call `publishUserNotification(recipients)` (`server/lib/cloud-live-sync.ts`) after the rows are stored. It sends a content-free `notification.created` to the recipients' `/api/notifications/live` sockets (NOT-001.5), which run in Cloud and in Self-host on PostgreSQL. The handshake needs the same origin, the `token` session cookie and a user who still exists; in Cloud, the user must also still be linked to SSO. Team sockets (`/api/cloud/live-sync`) stay Cloud-only and never carry it. `GET /api/notifications` returns `live`, so the bell connects only where the channel exists. `src/lib/live-socket.ts` holds the reconnect logic shared with Team sync. A reverse proxy in front of Self-host must forward WebSocket upgrades, or the bell falls back to refetching on focus.
- `file.deleted` (moved to the Trash) and `file.restored` (NOT-001.6, `server/lib/file-notifications.ts`) come from the single-file trash and restore services of the four features. Their write only changes a row whose Trash state really differs, so a repeated request never notifies twice. Only the file's creator can do either, so the notice goes to the Project's owner, the Team Managers and its Editor grants (`projectEditors`), active members only, without the actor. A file in the Trash links to the Project page; a restored file links to itself. Project-wide trash, Empty Trash, auto-purge and permanent delete send nothing.
- `file.moved` (NOT-001.7, same module) comes from the four update services after a successful write. Autosave sends the Project on every save, so `notifyFileMoved` only notifies when the Project really changed, and a refused save (409) sends nothing. The editors of both Projects hear about it once each; the link opens the file and the bell shows "from → to".
- `project.access_granted` and `project.role_changed` (NOT-001.8, `server/lib/project-notifications.ts`) come from `setProjectAccess` and `clearProjectAccess` when the stored role really changed; the audit event id is the `source_event_id`. The member hears about it, and so does the Project creator when someone else made the change (their row also names the member). There is no `project.access_revoked`: an active member never drops below the default Commenter.
- `team.member_added` and `team.member_removed` (NOT-001.9, `server/lib/team-notifications.ts`) come from the Self-host Team service: adding or reactivating a member, and deactivating, banning or quarantining one. The member and the Team's other active Managers hear about it, without the actor; Managers' rows name the member. A removed member gets no link and sees the item as a Team they can no longer open. Cloud refuses these mutations (members come from SaaS, NOT-002), so the runtime never creates these events there.

## DB Client Indexes (BUG-180)

- An index can be more than its columns: an expression, `WHERE`, `INCLUDE`, an order, a prefix length and so on. The connectors compare what the database says about it with an index on only its columns (`server/lib/db-connectors/index-definition.ts`). When the two differ, the index gets a `definition`, the statement that creates it, and its `column_name` holds every part instead of a list of columns.
- Never write an index with a `definition` from its columns: that is another rule, often a stricter one. The structure panel only renames or deletes it, and the table SQL prints the `definition`. A new name alone never drops and adds an index again (`structure-index.ts`).
- MySQL takes a deleted column out of a composite UNIQUE index and keeps the rest, so Delete Column drops that index in the same statement and the dialog names it (`shared/db-client-indexes.ts`).
- CI has no PostgreSQL or MySQL server. After a change to a connector or a structure statement run `npm run test:db-client:integration`; `docker-compose.integration.yml` has both servers.

## DB Client Keys (BUG-187)

- A PostgreSQL constraint name is unique per table only. Read keys from `pg_constraint` by table id, never by name from `information_schema`, and look them up per table: a CTE with the keys of every table is read again for each table.
- The column form sends the foreign key of its column with every save. `foreignKeyStatements` (`structure-foreign-key.ts`) leaves one that did not change alone, refuses to change one over several columns, and keeps a replaced one `DEFERRABLE`.

## Trash (ERD-014.22)

- A file belongs to the deletion of its Project when both have the same `deletedAt`. So `softDeleteProject` writes one moment, only to files that are not in the Trash yet, and `restoreProject` brings back only files with that moment. The same rule is in IndexedDB for Guests (`src/lib/guest-trash.ts`).
- `/api/trash` (`server/routes/trash/`) lists, restores, undoes and deletes in every mode. The server decides for each item whether it belongs to the user in the active workspace; anything else is `not_found`. Empty Trash sends the items that its question named, never a moment: Undo gives an item its old moment back, so a moment cannot say what the user has seen.
- Whatever deletes an item of the Trash for good calls `holdInTrash` (`server/lib/hold-in-trash.ts`) first in its transaction, before it removes related rows. Without it a restore at the same moment loses the file.
- Undo is all or nothing. It is refused when an item has changed since.
- Only one file restored alone sends `file.restored`; several files or a Project send nothing.

## Public Share Links (BUG-142)

- `/view/<kind>/<uid>` and `/share/<kind>/<uid>` open one file read-only, also for guests. `usePublicDocument` loads it in `App` before `WorkspaceProvider` mounts; the provider never fetches it, or mounting it would repeat the request.
- Every `getPublic` controller uses `isShareOwner` (`server/lib/share-access.ts`): only the creator who can still open the file's Team skips the access token and expiry. Read the visitor with `resolveRequestUserId`, never with `supabase.auth` directly (it is null outside Supabase mode).
- A 401 from `/api/<feature>/public/` asks for the access token, so the global 401 interceptor ignores it.

## DB Client SQLite File (BUG-224)

- A SQLite account names its file twice: in `DbAccount.host` and in `DbCatalog.databaseName`. DB Clients, imports and Test open the one in the catalog, so `updateAccount` moves it with the account (`catalogsToMove` in `server/routes/connections/sqlite-account-file.ts`) and answers with `movedCatalogIds`.
- The two can differ in an account from version 2.2: its `host` is `localhost`, and only the catalog has the file. So when the path was not changed, the catalog moves only to a file that exists, or a new name for the account would break it.
- The browser keeps the schema and rows of a database until Refresh, so `forgetDatabases` drops them after a move. Otherwise the DB Client shows rows of the old file, and an edit of one is written to the new file.

## DB Client Values (BUG-193)

- The DB Client reads rows only through `readRows` (`server/lib/db-connectors/exact-rows.ts`). It takes every value as the database writes it, before the driver makes a Date, a Buffer or a rounded number of it. A value that is more than text, a number or a boolean travels as a small object (`DbCell` in `src/lib/db-cell.ts`: `hex`, `number`, `json`, `array`).
- Show and edit such a value with `cellText`, write it in a JSON export with `cellJson`, and write SQL and CSV only with `src/lib/db-row-export.ts`. Never use `String(value)`, `JSON.stringify(row)` or `new Date()` on a row. The server turns the objects of a key or a changed row back with `rowParameters`.
- A MySQL `TIMESTAMP` depends on the time zone of the session: a SQL export reads it in UTC and its file sets the same time zone around the INSERT lines (`insertFrame`).
- The MCP tool `db_query_read_only` reads through `readRows` too and writes its rows with `jsonRow` (BUG-195). `runReadOnlyQuery` returns JSON text: never parse and stringify it again, or the numbers inside a JSON column are rounded.
- `npm run test:db-client:integration` writes every column type out and in again on MySQL and PostgreSQL.

## DB Client Import SQL (BUG-197, BUG-198, BUG-206, BUG-209)

- The dialog sends the bytes of the file (`fileToBase64`), never `file.text()`, which replaces every byte that is not UTF-8. `readImportFile` turns them into statements or throws before anything is run. A UTF-8 file is sent as text. PostgreSQL and SQLite take only UTF-8.
- `mysqldump` writes binary values as they are, and the character set changes inside a dump: `CREATE TABLE` is always UTF-8. For such a MySQL file, a statement is a string with one character per byte and a `charset`, sent through `connectMysqlBytes`. `mysql-import-charset.ts` follows `SET NAMES` and `character_set_client` and accepts `utf8mb4`, `binary` and `latin1`. A file that is UTF-8 as a whole but names `latin1` is refused: it is a dump of text that only looks like UTF-8, or was saved again as UTF-8, and nothing tells which. Do not add a character set such as `gbk` or `sjis`: a backslash can be the second byte of a character there, so MySQL would read the file in another way than `readSql`.
- A literal that is not UTF-8 needs `_binary` in front of it or a binary column. MariaDB writes no `_binary`, so the column comes from the `CREATE TABLE` in the file; without one, the file is refused. In SQL mode without STRICT, MySQL would store `?` for such text and only give a warning.

- `readSql` (`server/routes/connections/sql-reader.ts`) splits a file by the rules of the database that runs it. Look for words in its `code`, where values, names and comments are hidden, and never split or search the raw text.
- A MySQL file may change only the session settings that `mysql-settings.ts` lists. It runs `sql_mode`, `time_zone`, `foreign_key_checks` and user variables, because the rows depend on them. The others are accepted and left out: the import sets the character set of each statement itself, and every statement is committed on its own. `/*!40101 SET … */` counts as a statement, and the reading follows the `sql_mode` that the file sets.
- The session of a MySQL or PostgreSQL import ends afterwards, also after an error, so nothing that the file changed in it reaches the connection pool.
- `postgresSql` (`postgresql-dump.ts`) is the only list of what a PostgreSQL file may have besides its tables. It accepts a `SET` or `SELECT` only in the exact form that `pg_dump` writes. A setting of the file runs as `SET LOCAL`, so it ends with the transaction.
- `ROLLBACK` does not undo `setval`, so `runPostgresImport` restarts the sequence first, in the same transaction. Then a failed import leaves the old value (PostgreSQL 10 and newer).
- The rows after `COPY … FROM stdin` are not SQL. Such a file is refused before any other check, with the `pg_dump` options to use.
- MySQL refuses a plain default on a JSON, TEXT, BLOB or spatial column (`text DEFAULT 'abc'`), so `normalizeMySqlCreateTableDefaults` leaves it out. A default in parentheses is an expression that MySQL accepts: it always stays. `hideNested` hides what is inside the parentheses of a column, so a comma, a parenthesis or the word DEFAULT in there is never taken for that of the column.

## Backup and Restore on PostgreSQL (BUG-212)

- `pg_dump` and `psql` run only through `startPostgresTool` (`server/lib/postgres-tools.ts`): without a shell, with the password in `PGPASSWORD`. What the user sees is a `BackupError`; any other message stays on the server.
- Restore is one `psql` transaction that empties `public` first and stops at the first error. `EMPTY_SCHEMA` drops the objects and keeps the schema, because the role of the app often does not own it. Objects in other schemas stay, so a backup that also holds another schema is refused as a whole.
- psql takes the end of a file for the end of the rows. `writeRestoreScript` therefore refuses a file without the last line of `pg_dump`; it also leaves out the lines that only the owner of the schema may run, and settings that an older server does not know. A line about an owner or a right may fail without the rest (`ifRoleAllows`), because the role of a backup can be gone or be another one than the app has now. Lines are changed only between statements, never inside a text or a function body (`openQuote`).
- The log names the row that PostgreSQL refused, never its text (`readReason`).
- After the Restore, `finishRestore` updates the tables of an older version as the server does at its start, and puts the list of backups back. Tables that are new since that version come with the next restart (`prisma db push` in the Docker entrypoint).
- `server/lib/local-backup.integration.test.ts` needs a real server and `pg_dump`; it is part of `npm run test:db-client:integration`. Run it also on a server older than 17 after a change to the Restore.

## Backup and Restore on SQLite (BUG-213)

- Restore and Import Database replace the content of the database that is open, never the file: `erdbpro mcp` keeps the old file open, and in WAL mode the changes in its `-wal` file would become part of the new one. `restoreSqlite` (`server/lib/sqlite-backup.ts`) copies all pages in one transaction, so a Restore that fails or is killed changes nothing, and a program that is already open reads the new content at once.
- `backup()` of better-sqlite3 also reports success when a lock kept it from copying. `restoreSqlite` therefore looks for its mark (`user_version`) in the database and tries again for 30 seconds. SQLite does not copy pages of another size into a WAL database, so `unpackSqliteBackup` gives the copy the page size of the database first.
- `finishRestore` (`server/lib/restore-finish.ts`) does the rest for both databases. `updateDatabase` is what the server also runs at its start, so a backup of an older version can be used at once: put every new repair of old tables there, not in `run.ts`.
- The list of backups describes files on the disk, so it stays as it was before the Restore. The one inside a backup is older than its own file. Desktop and CLI also add the entries that only an imported database knows, when the file is still there and has a name the app gave it, because Auto Backup deletes the files of old entries.
- `server/lib/sqlite-restore.test.ts` runs the real server code while another process has the database open; it is part of `npm run test:sqlite`.

## Account Update — Mode-Aware

| Mode | Behavior |
|------|----------|
| Desktop (Tauri) | Edit name + email, no password (fixed at install) |
| Web Pure PG | Edit name + email + password (verified by current password) |
| Web Supabase | Read-only display (blue banner) |

**User name field**: `user.user_metadata?.full_name || user.user_metadata?.name || email.split('@')[0] || "User"`. Always check both `full_name` (Supabase) and `name` (local auth).

## Known Bug Patterns

| Pattern | Symptom | Fix |
|---------|---------|-----|
| Stale session list after auth | `listSessions` returns same data after login | Remove `getUserId()` guard — server extracts JWT |
| Stale table list after delete | Empty/missing slots on page 1 | `tableRefreshKey` counter in context triggers re-fetch |
| ERD double-save on column edit | 2 saves for 1 change | `saveCanvas` in `useAutoSave` skips a canvas that the last save already wrote (`isCanvasSaved` in `useDiagrams`); the auto-save still syncs and broadcasts. Never skip an edit by the time since the last save: that lost the last edit (BUG-181). References are compared, so a direct save passes the canvas's own `edges`, not React Flow's styled `getEdges()` |
| Auto-generated docs lost on reload | ERD/Flowchart content disappears | Call `triggerDebouncedSync()` after `saveDiagram`/`saveFlowchart` in mount effect |
| Prisma cache stale after schema switch | Wrong model in queries | `rm -rf node_modules/.prisma/client` before regenerate |
| `projectId` in `sendMessage` stale | Callback references old project | Use ref not state — breaks dependency chain |
| Edge handle suffix mismatch after flip | Edge invisible (data saved but not rendered) | Self-heal source/target suffix after flip |
| Guest `hasPendingSyncs` stuck | Save indicator shows forever | `isGuestCheck()` guard in `triggerDebouncedSync` |
| Login second round-trip | Login page stays visible after success | Use `handleLogin(userData)` synchronous — no `checkAuth()` call |
| Edge reconnect preserves old edge | Edge snaps back to original | Use atomic `reconnectEdge()` from `@xyflow/system`, not filter + connect |
| DBML linter and converter read different text | Red underline in DBML that applies fine, or an error marked on the wrong line | Text that `dbmlToERD` prepares for the parser needs the same step in `DBMLEditorLinter`. Empty the lines, do not remove them. For `Checks`, `src/lib/dbml-checks.ts` finds the blocks once for both: `blankDBMLChecks` empties only what `readDBMLChecks` reads |
| Base-UI select focus-out close | Column type dropdown closes mid-typing | `eventDetails.cancel()` on `'focus-out'` reason |
| shadcn state class that never applies (DATA-010) | A switch looks the same on and off, or a disabled control is not dimmed | The components in `src/components/ui` are Base UI, not Radix: they set `data-checked`, `data-unchecked` and `data-disabled`, never `data-state`, and a switch or checkbox is a `<span>`, which is never `:disabled`. Write `data-checked:` and `data-disabled:` |
| Right panel `fitView` in split view | A panel outside the pane moves nothing or the other pane | Keep canvas controls inside the pane (the ERD panel and toolbar live in `ERDView`) |
| `fitView()` does nothing on the ERD canvas | Canvas stays put until some other node change | React Flow 12 queues `fitView` behind a no-op nodes update that `ERDView` drops; use `fitTables` (`src/lib/erd-fit.ts`) + `setViewport` |
| Selected ERD edge hidden | Orange line stays under overlapping lines | `elevateEdgesOnSelect` is off; `styleErdEdges` raises `edge.selected` (hover stays above) |
| Cloud Teams hidden after a deploy | `/api/teams` returns no Teams until members sign in again, data intact | Cloud signs Teams with a key derived from `CLOUD_WEBHOOK_SECRET`, never with a file in the container (`server/lib/team-provisioning.ts`, BUG-170); after changing that secret, run `cloud:sync-ai-availability` in the SaaS |
| Linux AppImage stops at once | "version `GLIBC_2.43' not found": the AppImage carries the libraries of the build image but not its glibc | Build Linux on a numbered Ubuntu image, never `ubuntu-latest`. The matrix in `build.yml` holds the image and its glibc version, `scripts/check-linux-glibc.mjs` fails the build when a file needs a newer one. Read the removal dates in `actions/runner-images` before changing it: `ubuntu-22.04` ends on 17 April 2027 (BUG-220) |
| `fetch('/api/…')` in the frontend | Works in the CLI and on Self-host, fails in Desktop with "HTTP 200" | The Desktop window has its own address, which answers every path with `index.html` and 200; the API is on port 3099. Always use `apiFetch`, also for a streamed answer (BUG-214) |
| A Desktop feature is empty in the CLI | Saved data is there after a restart, but its list stays empty | The CLI shows the same pages without `window.__TAURI__`. Ask `isInstalledApp()` whether the feature exists; look for the Tauri objects only before a call to a Tauri API (BUG-226) |
| Desktop server outlives its app | The next start opens "The local server stopped"; the new server exits with EADDRINUSE on port 3099 | The app holds the server's stdin (`ERDBPRO_EXIT_WITH_APP`), so the server exits when the app ends in any way, including the Windows updater's `exit(0)`. `src-tauri/src/leftover_server.rs` stops the server an older version left behind, only when its app is gone (BUG-141) |

## Notable Conventions

- UI work: read [`docs/agents/ui.md`](./docs/agents/ui.md) before you change a screen, a component in `src/components/ui/` or a token in `src/index.css`
- All files must be <400 lines — split on sight
- No boolean `isX` params that alter internal flow — use separate functions
- Business logic extracted to `src/lib/` or `src/hooks/`, not in components
- `isGuestCheck()` = `isGuestRef.current || sessionStorage.getItem('auth_mode') === 'guest'`
- `apiFetch()` for all API calls — set `VITE_API_URL` to migrate backend
- `cleanIdentifier()` strips backticks/quotes/brackets from SQL identifiers
- DB Client: a MySQL foreign key to another database has `ref_schema`, and its `ref_table` is `database.table`. The schema holds only the open database, so follow a key (ERD line, parent rows) only when `foreignKeysWithinDatabase()` gives it, and never look its table up by the bare name: saving would move the key (BUG-192)
- `sortOrder` column → handle rebuild via `updateNodeInternals`
- Library (BUG-225): name the files that use an image only through `objectUsage` (`server/lib/storage-usage.ts`), which adds `fileScopeWhere`. A file of another workspace can hold the same image key: it blocks the deletion, but the answer says only that the image is in use, the same as for an older version of a file
- Global 401 interceptor in `main.tsx` — respects `API_BASE_URL` prefix
- `res.on("close")` (not `req.on("close")`) for AI proxy — req fires too early
- Seed AI providers on every server startup (`seedAIProviders()`)
