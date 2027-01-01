# Desktop and CLI

Read this before you change `src-tauri/`, `cli/`, a build script, a release workflow, or a feature that exists only in installed apps.

## One code base

- Desktop, CLI and web use the same `src/` and `server/`. Never edit `cli/dist/` or `cli/dist-server/`; `npm run build:cli` creates them.
- Call the API with `apiFetch`, never with `fetch('/api/…')`, also for a streamed answer. The Desktop window has its own address, which answers every path with `index.html` and 200; the API is on port 3099. A plain `fetch` works in the CLI and on Self-host and fails only in Desktop.
- Ask `isInstalledApp()` (`src/lib/api.ts`) whether a feature of installed apps exists. The CLI shows the same pages without the Tauri objects, so look for those only right before a call to a Tauri API.
- On the server, ask `isDesktopInstall()` for anything that is allowed only to a single user on their own machine; see [database-and-migrations.md](./database-and-migrations.md#asking-for-the-mode).
- `onlyOwnPages` protects the local API from websites; see [access-and-security.md](./access-and-security.md#desktop-and-cli-only-answer-their-own-page).

## The Desktop server process

- The app holds the server's stdin (`ERDBPRO_EXIT_WITH_APP`), so the server exits when the app ends in any way, including the Windows updater's `exit(0)`. Without that the next start cannot use port 3099.
- `src-tauri/src/leftover_server.rs` stops the server an older version left behind, only when its app is gone.

## Linux builds

- Build on a numbered Ubuntu image, never `ubuntu-latest`. An AppImage carries the libraries of the build image but not its glibc, so a newer image makes an app that does not start on older systems.
- The matrix in `.github/workflows/build.yml` holds the image and its glibc version, and `scripts/check-linux-glibc.mjs` fails the build when a file needs a newer one. Look up when GitHub removes an image (`actions/runner-images`) before you change it.
