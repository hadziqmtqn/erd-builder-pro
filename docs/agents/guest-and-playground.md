# Guest mode and the Playground

Read this before you change a data hook, a page that guests can open, or anything that checks for a signed-in user.

## Guest mode

- A guest's data is in IndexedDB. Never call a signed-in API for a guest, and do not mount anything that polls one (`McpApprovalPrompt`, `useFileChanges`, Project summaries).
- In the data hooks, ask `isGuestCheck()` (`isGuestRef.current || sessionStorage.getItem('auth_mode') === 'guest'`), not the `isGuest` value of the render: it is still false on the first render and stale in callbacks.
- Every early return for a guest must call `setIsLoading(false)`, or the page loads without end.
- `triggerDebouncedSync` returns early for a guest. Otherwise the save indicator never stops.
- Look files up in IndexedDB, not in the lists: `notes`, `flowcharts` and `diagrams` only hold what was opened or created since the page loaded, so after a reload they are empty. Use `src/lib/guest-files.ts`: `findGuestFile` (by `id` or `uid`), `listGuestProjectFiles`, `loadGuestDashboard`, `searchGuestFiles`, `deleteGuestProjectFiles`.
- Every guest save writes the file itself, so when a guest file is opened the saved file wins over an older draft.
- AI Chat works for a guest only with `GUEST_AI_ENABLED=true` and their own API key. Never use a stored key of another user. The sessions stay in the browser.
- A guest takes their data along as a JSON export. `POST /api/guest/import` adds such a file to an account, in every mode: it streams its progress as NDJSON and writes in batches, so a failed import can leave a part of the files.
- Guests cannot upload. `storeNoteImage` (`src/lib/note-image.ts`) keeps a note image inside the note as a data URL, and Excalidraw keeps its images in the drawing.

## Playground

- `PLAYGROUND_MODE=true` runs the public demo without login: every visitor is a guest, there is no AI, and the server opens no database.
- `isPlaygroundMode()` in `server/lib/config.ts` is the only check. It stays off, with one warning in the log, when `AUTH_MODE=sso`, `DATABASE_URL`, `SUPABASE_URL`/`VITE_SUPABASE_URL` or a Desktop or CLI install is present, so it can never replace a real login. Do not weaken that.
- `isDesktopMode()` is also true there, because `DATABASE_URL` is empty. `getInstallMode()` answers `vercel` or `web`, never `desktop`.
- The browser learns the mode from `/api/me`, its first request, and goes straight to guest. Never pass through `isAuthenticated: false`: that flashes the login page and sends a deep link to the Dashboard.
- `useAuth().isPlayground` hides Log out, the account name and AI, and shows `PlaygroundBanner`.
- `api/ai-proxy.ts` does not go through Express, so it has its own `PLAYGROUND_MODE` check.
