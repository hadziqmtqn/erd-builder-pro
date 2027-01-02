# ERD Builder Pro: agent guide

Rules for every change in this repository. Rules for one feature are in [`docs/agents/`](./docs/agents/): **before you edit or review code, read each file whose row in [Topic files](#topic-files) matches the paths you touch.** They are not loaded automatically.

## Project

ERD Builder Pro is a workspace for Notes (Tiptap), ERDs and Flowcharts (React Flow), Drawings (Excalidraw) and an AI Assistant, plus a DB Client in the Desktop app and the CLI. One code base runs as official Cloud, Self-host, Desktop (Tauri) and CLI.

| Path | Content |
|------|---------|
| `src/` | React frontend: `components/`, `hooks/`, `lib/`, `routes/`, `providers/`, `contexts/` |
| `server/` | Express API: `routes/<feature>/`, `lib/`, `mcp/` |
| `shared/` | Types and rules that both sides use |
| `prisma/` | One schema and one migrations folder per database |
| `api/` | Vercel entry points; `api/ai-proxy.ts` does not go through Express |
| `src-tauri/`, `cli/` | Desktop shell and CLI around the same frontend and server |
| `workers/` | Cloudflare Workers, separate from the app |

- All data access goes from the browser through `apiFetch` (`src/lib/api.ts`) to Express and Prisma. The frontend has no database client.
- `WorkspaceContext` holds the state of the workspace. The page, every split-view pane and every tab have their own `WorkspaceProvider`, so never assume that there is one. `AuthProvider` holds the session, and `AIActionContext` connects the AI Assistant to the active view.

## Commands

```bash
npm install                          # Packages and Prisma clients
npm run dev:pg:local                 # Push the PostgreSQL schema, then run the full app
npm run dev                          # The same without the schema push
npm run lint                         # Type check (tsc); must pass
npm run test:pg                      # All tests except the SQLite ones
npm run test:sqlite                  # Tests that need the SQLite client
npx vitest run <path>                # One test file
npm run test:db-client:integration   # Needs PostgreSQL and MySQL (docker-compose.integration.yml)
npm run build                        # Production build of the frontend
npm run build:cli                    # Full local CLI package
```

CI runs `npm test` (both test sets) and `npm run lint` on every pull request. It has no database servers, so it skips the integration tests: run them yourself after a change to a connector, an import or a Restore. Do not run `test:pg` and `test:sqlite` at the same time in one checkout, because each generates its own Prisma client.

## Product and security rules

These rules constrain code in every mode. Do not weaken them to make a feature easier.

- **One Team model.** Every document belongs to a Personal Workspace or a Team. Do not add private packages, private forks, or a second nested Team.
- **Server-side authorization only.** Every Team-scoped request re-checks membership, member status, and entitlement on the server. Browser state, cached grants, and Team IDs from the client are never proof of access.
- **Generic not-found.** A resource owned by another user or Team returns the same not-found response as a missing one. Never reveal that a protected resource exists.
- **Locked Team keeps data.** When a Team is locked or revoked, deny Team access per request and keep its data. Never delete documents as a licensing reaction. The Personal Workspace stays usable.
- **Self-host data stays local.** Self-host users, documents, office data, and AI credentials are never sent to the Cloud control plane. Cloud telemetry is aggregate and redacted only; Self-host sends none.
- **Official Cloud has no local SuperAdmin.** Identity, Team membership, roles, subscription, entitlement, billing, and AI configuration come from the control plane; the runtime keeps only the minimum local mapping.
- **MCP never writes without the user.** An agent proposes a change, and the app applies it only with the user's approval in the app, for that one request or as a standing permission the user gave there. An agent, server instructions or a Skill never approve a write. A change that removes or replaces content always asks. There are no delete tools, and the DB Client stays read-only through MCP.
- **Public MCP** is Web-only and limited to explicitly allowed Personal or Team documents. Writing needs the separate `mcp:write` scope, and every propose and apply re-checks membership, role, Team status, and entitlement. With Supabase Auth it is read-only.
- **Separate secrets.** Instance-license and Cloud-user tokens use separate audiences, signing keys, and session paths. Webhooks stay signed, replay-protected, and idempotent.
- **Preserve installed data.** Migrations are additive and idempotent; never reset, truncate, or rebuild user data in startup code.
- **No internal details in answers.** Never send a stored password or API key to the client, nor the message of an unexpected error. Only messages written for the user go out (`RequestError`, `BackupError`, quota errors). The DB Client is the exception: it shows the user the error of their own database.

## Rules that protect user content

The short form. The topic files have the details, and they apply as strictly as this list.

- A save sends the version of the content its own editor shows, so the server can refuse to overwrite someone else's edit. Never take that version from somewhere else.
- A file that fails to load is never an empty file. Do not show an editable empty canvas for it, and never save one over the file.
- A save function reports failure. When the browser could not store an edit, do not sync, broadcast or clear it, and do not leave the file. A draft that only the server refused is safe in the browser and keeps nothing open.
- Whatever stops a save timer saves the edit first. The only exceptions are an action that drops the edit on purpose (Load latest, Restore version, delete) and a newer edit that takes its place.
- A write that changes the content of a file raises its `version`.
- In the DB Client, never rebuild an index or key from its columns when its definition says more, and never pass a row value through `String()`, `JSON.stringify()` or `new Date()`.
- Restore and Import Database finish as a whole or change nothing. So does Import SQL in the DB Client, except on MySQL, which commits every statement.

## Database modes

| Mode | Detection | Login | Schema |
|------|-----------|-------|--------|
| PostgreSQL (main) | `postgresql://` and no `SUPABASE_URL` | Local password | `schema.pg.prisma` |
| Official Cloud | PostgreSQL and `AUTH_MODE=sso` | SSO; local password routes are disabled | `schema.pg.prisma` |
| Desktop and CLI | `file:` or `.db` URL, or none; install mode `desktop` or `cli` | Automatic; the one user is admin | `schema.sqlite.prisma` |
| Docker with SQLite | `file:` URL and `ERD_INSTALL_MODE=docker` | Local password, admin setup on the first run, SuperAdmin per user | `schema.sqlite.prisma` |
| Supabase (discontinued) | `postgresql://` and `SUPABASE_URL` | Supabase JWT | `schema.prisma` |

- Ask for the mode with the functions in `server/lib/config.ts`. `isDesktopMode()` only says that the database is SQLite; anything allowed only to a single user on their own machine must use `isDesktopInstall()`.
- Supabase mode gets no new features, fixes or tests. Its code stays until the owner approves the removal.
- A schema change needs both the PostgreSQL and the SQLite schema, each with a migration.

## Code conventions

- Keep source files under 400 lines. Split a file when a change would take it past that.
- Put business logic in `src/lib/` or `src/hooks/`, not in components.
- Do not add a boolean `isX` parameter that changes what a function does inside. Write two functions.
- Call the API with `apiFetch`, never with `fetch('/api/…')`, which fails in Desktop.
- In data hooks, ask `isGuestCheck()` instead of the `isGuest` value of the render.
- Files have a numeric `id` and a UUID `uid`. Match both when you look one up.
- Files that the server also imports from `src/` use relative imports ending in `.js`, not the `@/` alias.
- Style, state and component conventions are in [`CONTRIBUTING.md`](./CONTRIBUTING.md#code-style).

## Contributing

- Branch from the latest `master`, keep one issue or roadmap ID per branch and pull request, and open the pull request against `master`, in English, with `Fixes #<issue>`. Branch names, commit format and roadmap IDs are in [`CONTRIBUTING.md`](./CONTRIBUTING.md).
- Roadmap IDs are assigned by maintainers only. Never invent one.
- Do not add a fix to this file. [`CONTRIBUTING.md`](./CONTRIBUTING.md#agent-documentation) says what belongs here, in a topic file, or next to the code.

## Topic files

| When you touch | Read |
|----------------|------|
| Loading, editing, saving, syncing, reloading, restoring or deleting a Note, ERD, Flowchart or Drawing: `src/providers/`, `src/hooks/use{Note,Diagram,Flowchart,Drawing,AutoSave,SyncService,ERDSession,FailedSaves,LeaveGuard,SaveBeforeLeaving,ReplaceActiveDocument,CompanionERDSave,Trash}*`, `src/lib/{shown-documents,failed-saves,draft-,open-file-edits,file-load,localPersistence,pane-save,workspace-save}*`, `src/components/FileWorkspace.tsx`, `src/routes/*EditorRoute.tsx`, `server/routes/{notes,diagrams,flowcharts,drawings,entity-changes}/`, `server/lib/{last-save,versioned-write,restore-versions}.ts`, `server/mcp/changes.ts` | [saving-and-loading.md](./docs/agents/saving-and-loading.md) |
| The ERD canvas, relationships, Explorer, schema diff or right panel: `src/components/diagram/`, `src/components/views/ERDView.tsx`, `src/components/notes/NotesCompanionPane.tsx`, `src/hooks/{useERD,useRightPanelInset}*`, `src/lib/{erd-,schema-,relation-types,table-details}*` | [erd-canvas.md](./docs/agents/erd-canvas.md) |
| The ERD table editor: `ERDTablePopover`, `PropertiesPanel`, `handleEntityUpdate`, `src/hooks/{useEditingEntity,useWaitingTableEdit,useAutoSave}.ts`, `src/lib/{table-rebase,table-names,column-names}.ts` | [erd-table-editor.md](./docs/agents/erd-table-editor.md) |
| DBML, Import SQL into an ERD, SQL export, Laravel migrations, schema check: `src/lib/{dbml,sql,laravel,repository-schema}*`, `src/components/diagram/DBML*`, `src/components/modals/SQLImport*`, `src/hooks/useDiagrams.ts`, `server/lib/{schema-check,repository-schema-diff}.ts` | [erd-schema-text.md](./docs/agents/erd-schema-text.md) |
| Flowcharts: `src/components/flowchart/`, `src/components/Flowchart*`, `src/components/views/FlowchartView.tsx`, `src/lib/flowchart-*`, `src/components/ai/actions/flowchart*` | [flowchart.md](./docs/agents/flowchart.md) |
| The AI Assistant: `src/components/ai/`, `src/hooks/{aiChat,aiEntityContext}/`, `src/hooks/useAI*`, `src/contexts/AIActionContext.tsx`, `server/routes/{ai,ai-chat,ai-rules,ai-settings}/`, `api/ai-proxy.ts` | [ai-assistant.md](./docs/agents/ai-assistant.md) |
| Anything a guest can open, `isGuest` checks, `PLAYGROUND_MODE`, `src/lib/guest*`, `server/routes/guest-import/` | [guest-and-playground.md](./docs/agents/guest-and-playground.md) |
| The DB Client: `src/components/db-connect/`, `src/routes/DbClientEditorRoute.tsx`, `src/hooks/{useDataViewer,useRecordEditor,useStructureEditor,useConnections}*`, `src/lib/db-*`, `shared/db-client-indexes.ts`, `server/lib/db-connectors/`, `server/routes/{connections,db-clients}/`, `server/mcp/{service,tools}.ts` | [db-client.md](./docs/agents/db-client.md) |
| Import SQL in the DB Client: `server/routes/connections/{import,sql-reader,mysql,postgresql-dump,structure.controller}*`, `server/lib/db-connectors/mysql.ts`, `src/lib/file-base64.ts` | [db-client-import.md](./docs/agents/db-client-import.md) |
| Backup, Restore, Import Database: `server/routes/backups/`, `server/lib/*{backup,restore}*`, `server/lib/{postgres-tools,sqlite-import,database-update}.ts` | [backup-and-restore.md](./docs/agents/backup-and-restore.md) |
| `prisma/`, `server/lib/config.ts`, `server/lib/startup-*`, migration code, checks for the database or install mode | [database-and-migrations.md](./docs/agents/database-and-migrations.md) |
| Login, accounts, Teams, Projects, roles, search, public links, the Library, MCP access, middleware: `server/index.ts`, `server/routes/{auth,teams,users,projects,search,storage,storage-usage}/`, `server/routes/control-plane.ts`, `server/mcp/`, `server/lib/{team-,share-access,own-pages,middleware,session-user,project-access,storage-usage}*`, a `getPublic` controller, `src/main.tsx`, `src/hooks/{useAuth,usePublicDocument}*`, `src/lib/public-document.ts` | [access-and-security.md](./docs/agents/access-and-security.md) |
| Notifications, the bell or the live channels: `server/lib/*notifications.ts`, `server/lib/cloud-live-sync.ts`, `server/routes/notifications/`, `server/routes/diagrams/discussion*`, `src/components/NotificationBell.tsx`, `src/lib/live-socket.ts` | [notifications.md](./docs/agents/notifications.md) |
| `src-tauri/`, `cli/`, build scripts, release workflows, features only in installed apps | [desktop-and-cli.md](./docs/agents/desktop-and-cli.md) |
| `src/components/ui/`, control styling, the theme | [ui-components.md](./docs/agents/ui-components.md) |
