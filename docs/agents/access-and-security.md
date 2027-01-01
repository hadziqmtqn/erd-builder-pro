# Access, accounts and API security

Read this before you change authentication, sessions, Teams, public links, the Library, account settings or the middleware in `server/index.ts`. The product rules in [`AGENTS.md`](../../AGENTS.md#product-and-security-rules) come first.

## Every API route

- Validate the input of a new endpoint, and of every endpoint that writes or reaches another system. Use Zod for it. Keep Helmet and the rate limits (global, login, AI proxy, upload, public MCP), and give a new sensitive endpoint its own limit.
- Send the client only messages written for the user: a `RequestError`, a `BackupError` or a quota error. `handleError` (`server/lib/utils.ts`) logs every other error and answers with a general message. The DB Client shows the error of the user's own database.
- Never return a stored API key or password; a masked value (`'***'`) says only that there is one. In the AI and storage settings a masked value in a request means "not changed". A DB Client account is different: an empty password keeps the saved one, only `null` removes it, and `'***'` would be stored as the password.
- Use a stored key only for the user it belongs to.
- Production accepts other addresses only from `CORS_ORIGINS` and the fixed list in `server/index.ts` (the Desktop window, `localhost`, `*.vercel.app`, `*.orb.local`). Do not widen that list; a new address goes into `CORS_ORIGINS`.
- The server turns response keys into snake_case, except under `/api/accounts`, `/api/catalogs`, `/api/storage` and `/api/teams`. Read `is_desktop`, not `isDesktop`.
- The frontend has no database or Supabase client. All calls go through `apiFetch` → Express → Prisma.

## Who may do what with a file

- Find a file with the functions of `server/lib/team-scope.ts`, never by its id alone: `fileIdentifierWhere` to read, `editableFileIdentifierWhere` to change its content, `ownFileIdentifierWhere` to trash, restore or share it.
- Only the creator of a file can trash, restore or share it. In a Team the creator also needs full access: a Manager who limits them to Viewer or Commenter in the Project takes it away.

## MCP

- Every change goes through propose and apply (`server/mcp/proposals.ts`), and apply checks the access again. Do not add a tool that writes at once.
- A standing permission ("Always allow") covers only the categories the user granted to that client, and at most `ALWAYS_ALLOW_HOURLY_LIMIT` changes an hour.
- A change marked `onceOnly` always asks: Restore version, removing or replacing content, a teammate's file, a new Team Project. Mark a new kind of change the same way when it takes something away or reaches other people.

## Desktop and CLI only answer their own page

- `onlyOwnPages` (`server/lib/own-pages.ts`) runs before every route in Desktop and CLI. It accepts the Desktop window (`tauri://localhost`, on Windows `http://tauri.localhost`), the server's own `localhost` or `127.0.0.1` address, and `CORS_ORIGINS`. Keep it first: without it any website the user opens can call the local API, which signs in by itself.
- Add a path to its `Sec-Fetch-Site` exception only when the Desktop window loads it without an `Origin` (an `<img>`). Programs without an `Origin` (curl, the CLI) stay allowed.
- If `useHttpsScheme` in `tauri.conf.json` changes, the Windows address changes too.

## Sessions in the browser

- `AuthProvider` holds the session. After a login call `handleLogin(userData)`, and after an account update `setUser`, with the user from the response. Do not ask the server again: the login page stays visible meanwhile.
- The server finds the user from the session. Do not hold a request back because the browser does not know the user id yet.
- The `fetch` wrapper in `src/main.tsx` signs the user out on a 401 from our own API. Login, logout, `/api/me` and public documents are left out of it.

## Public share links

- `/view/<kind>/<uid>` and `/share/<kind>/<uid>` open one file read-only, also for guests. `usePublicDocument` loads it in `App` before `WorkspaceProvider` mounts. The provider never fetches it, or mounting it would repeat the request.
- Every `getPublic` controller uses `isShareOwner` (`server/lib/share-access.ts`): only the creator who can still open the file's Team skips the access token and expiry. Read the visitor with `resolveRequestUserId`, never with `supabase.auth` directly.
- A 401 from `/api/<feature>/public/` asks for the access token; it does not mean that the user is signed out.

## Library

- Name the files that use an image only through `objectUsage` (`server/lib/storage-usage.ts`), which adds `fileScopeWhere`. A file of another workspace can hold the same image key: it blocks the deletion, but the answer says only that the image is in use, the same as for an older version of a file.

## Cloud Teams

- Cloud signs Teams with a key derived from `CLOUD_WEBHOOK_SECRET` (`server/lib/team-provisioning.ts`), never with a file in the container: the file is gone after a deploy, and every Team stays hidden until its members sign in again. After that secret changes, `cloud:sync-ai-availability` has to run in the control plane.

## Account settings

| Mode | What the user can change |
|------|--------------------------|
| Desktop and CLI | Name and email. There is no password to change. |
| PostgreSQL with local login | Name, email and password. A new password needs the current one. |
| Supabase (discontinued) | Nothing; the page is read-only. |

- Read a user's name from both `user_metadata.full_name` and `user_metadata.name`, then fall back to the part of the email before the `@`.
