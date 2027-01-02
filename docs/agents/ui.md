# UI work

Read this before you change a screen, a component in `src/components/ui/` or a token in `src/index.css`.

It applies to the redesign, which is done in stages. A bug fix on a screen that is not redesigned yet keeps that screen's current look.

## Sources

Use them in this order:

1. The owner's approved decisions: [`docs/design/decisions.md`](../design/decisions.md).
2. The design system: [`docs/design/design-system.md`](../design/design-system.md).
3. The reference images of the approved mockup.

The two files are English summaries, so that everyone can read them here. The official versions are the owner's audit document (decisions and stages), design system and mockup. They are linked from the task of each stage and are not stored in this repository, and neither are the images. When a summary differs from the official version, the official version is right: correct the summary in the same pull request.

If the sources disagree, or a screen has no reference, stop and ask. Existing screens are not a style reference.

## Rules

- The approved mockup sets the look: layout, sizes, colors, icons, states and text. Do not add, mix in or keep another style, not even as an improvement.
- Build with `src/components/ui` and the tokens in `src/index.css`. Never copy the mockup's HTML or CSS. New components use Base UI, not Radix.
- Something looks wrong in one screen: fix the shared component.
- No raw Tailwind colors, hex values, `rounded-[..]`, `shadow-md/lg/2xl`, `transition-all`, native `<select>`, or `backdrop-blur` on permanent surfaces. Exports and colors the user picks may use hex.
- UI text follows the mockup, but must be true in Cloud, Self-host, Desktop and Guest. Report text that is not.
- No new dependency or extra feature without the owner's approval.
- Keep save, undo, version and permission logic as it is, unless the task says otherwise.
- Before coding, list the references, the components, and what is missing.
- Done means: the normal state next to the reference at 1440, 820 and 390 px, light and dark, plus one screenshot each of the empty, loading, error and long-name states. List every remaining difference.

## Where things are

| Need | Use |
|------|-----|
| Color, corner, shadow | The tokens in `src/index.css`, through their Tailwind class: `bg-pane`, `text-success`, `rounded-tile`, `shadow-card` |
| Color and icon of a file type | `FILE_TYPE_LOOK` in `src/lib/file-type-look.ts`, or `<FileTypeIcon>`. No other map |
| Theme of a code editor | `codeEditorTheme(resolvedTheme)` in `src/lib/codemirror-theme.ts` |
| Combining classes | `cn()` in `src/lib/utils.ts`. Add a new corner or shadow name to its list, or `cn()` keeps both classes |

- `muted`, `secondary`, `accent`, `border` and `input` are translucent. A surface that covers other content, such as a sticky header, needs `bg-pane`, `bg-card` or `bg-popover`.
- Muted text is `text-muted-foreground` without an opacity: a lighter gray is below 4.5:1.
- Every button with only an icon and every field without a visible label has an `aria-label`. Never put a button inside a button: place them side by side.
- On a touch screen default and large buttons, text fields, selects, tab bars and menu rows are 44 px high (`pointer-coarse:` in `src/components/ui`). For the smaller buttons `src/index.css` enlarges the tap area to 44 px without changing their size, except a button that holds or is inside another control. Do not remove `position: relative` or use `::before` and `::after` of a button for something else. A button that lies over another button needs a `z-index`, and the larger one needs `tap-beside-action`, or a tap on the smaller one can open the larger one. A bar of buttons that scrolls sideways needs `overflow-y-hidden`, or it also moves up and down.

## Top bar, file row and sidebar (ERD-014.2)

- The top bar (`MainHeader`) holds what belongs to the window: the sidebar button, the tabs, the button for a new file, Discussions and the Assistant. Its parts are `Capsule` and `CapsuleButton` (`src/components/ui/capsule.tsx`), which set the 42 px height, 50 px on a touch screen.
- What belongs to one file is in its own row, `FileRow` (`src/components/file-row/`), inside the workspace of that file, so each file in split view has one: save status, Comments, Share, Export and the "More" menu. Add an action of a file to `useFileActions`; the menu and the phone sheet both read that list. On a phone `FilePhoneBar` is the only bar.
- The save status comes from `useFileSaveStatus`. It says "Saved" only when nothing waits any more, and nothing while the file loads or after it failed to load. Do not show it from another source.
- The canvas is drawn under both bars, but the box of React Flow is only the part that can be seen (`FileCanvas`), so positions and `fitView` stay right. Do not move that box.
- The tab bar shows only the tabs that fit (`src/lib/file-tabs.ts`); the other files are in the list next to it. The order never changes and the open file always has a tab.
- A new tab bar uses `Tabs` from `src/components/ui/tabs.tsx`, so the arrow keys work.

## Editor of a canvas (ERD-014.3)

- A canvas has one panel. Its list, the editor of one item and a detail of that item take turns in it; do not add a second panel, a popover or a dialog for a property. Use `PanelHeader` for the title with "Back" and "Close".
- A list of items with many properties, such as columns, shows one row per item and opens the form of one item in its place (`table-editor/column-row.tsx`). The form stands directly in it, without "More settings".
- Tools are in one capsule at the bottom center of the canvas (`ERDToolbar`), the zoom in a second one next to it (`ERDZoomBar`). Only the main action and a mode that has steps (Link tables) have a label; the other buttons have a tooltip. On a phone the capsule holds at most four buttons and "More tools", which opens the rest in a `BottomSheet`.
- The form of a panel goes from one to two columns with `@min-[30rem]/panel:`, because its width does not follow the screen.
- A Flowchart (ERD-014.8) has the same panel, toolbar and zoom: `FlowchartPanel` and `FlowchartToolbar` are made of the parts that `ERDToolbar` and `ERDPanelList` export. Change a shared part there, and look at both editors.
- A name that may not fit uses `CutName`: it cuts the middle and keeps the last word. Put `useCutNameTip` once on the element around the names, not one tooltip per name.

## Link tables (ERD-014.18)

- The first click picks the table others belong to, the second the table that gets the foreign key. `LinkTablesBar` always says the current step; its sentences are in `src/lib/link-tables-text.ts`.
- What the second click will do is on the canvas before it: the new column in its place, and a dashed `info` line. The preview is only in what `ERDView` hands to React Flow (`preview` of `useLinkTables`), never in `nodes` or `edges`, so the auto-save cannot store it.
- Everything works without a pointer that hovers: a tap or Enter picks, focus shows the same preview as the pointer, and the list in the panel picks too.
- While the name of a column is asked, a click on another table only goes back to the second step with that table's preview. The next click links it.
- Escape, Cancel, the button itself, a click on the empty canvas and another file stop it and change nothing.

## Files in lists (ERD-014.5)

- A list of files shows `ListedFile` rows (`src/lib/listed-file.ts`): the Project page (`src/components/project-files/`, as a table, as cards, or as lines on a phone) and the pinned files in the sidebar. Their three dots and their right click come from `useListedFileActions`, drawn by `ListedFileMenu` and `ListedFileContextMenu`. What only an open file can do stays in `useFileActions`.
- "Pin to sidebar" comes from `usePinAction` and belongs in every menu of a file. Pins are personal. `GET /api/pins` decides on every request which of them the user may open in the active workspace, and leaves the others out without a word. A Guest keeps them in this browser.
- `useSidebarLists` keeps the pinned files and the file count of each Project up to date. After a change to a file that no page load follows, call `reportFileEdit()`.
- A list of a user or a Team goes through `ScopedLoader`, so it never shows the files of the workspace that was open before.

## Search (ERD-014.14)

- Search (`src/components/search/`) opens with ⌘K or Ctrl+K, from the sidebar, and on a phone from the top bar. `useSearchSources` makes its rows and `searchGroups` picks and sorts them. To let Search find a new kind of thing, add it there; a new page of Settings goes in `settingsSections` (`src/lib/settings-pages.ts`), which Settings and Search both read.
- Names of files and Projects come from `GET /api/search`. The server decides on every request what the user may open, also for the recent files and a single letter, and limits the rows in the database query. Never filter in the browser what a user may not see. A Guest gets the same answer from `searchGuestFiles`. `nameRank` (`shared/name-match.ts`) is the one rule for what fits best.
- A row opens a file the way a link does, so the leave guard, `flushPendingSaves` and the split view stay in charge. A table of the open file goes through `goToTable`: only the view that shows that file (`useGoToTable`) moves its own canvas.
- The field keeps the focus and names the selected row with `aria-activedescendant`. Enter that comes before the answer waits for it.

## Connections and New DB Client (ERD-014.10)

- `NewDbClientDialog` (`src/components/db-connect/`) is the only place where a connection is chosen, added, edited and deleted. Open it with `handleOpenCreateDocument('db-client')`, only where `isInstalledApp()` is true: no other server has DB Client, so nothing may ask for connections there (BUG-226).
- The interface says "connection" for a saved server or SQLite file. "Account" is only its name in the code, the API and the database.
- `useNewDbClient` holds the steps. A connection is saved only after it connected, and an answer counts only while nothing else was asked for and the dialog is open. Use `begin()` for a new request, or a late answer changes what is on screen now.
- The text of a problem comes from `connection-problems.ts`, chosen with the `reason` of the server (`server/lib/db-connectors/connection-problem.ts`). What the driver said is only the small last line, without the user and password of an address.
- A new SQLite file becomes a connection and a DB Client in one step, and the connection goes again when that fails (BUG-137). A database that was added for a DB Client that could not be made goes again too, unless something else uses it. Deleting a connection also deletes its DB Clients, the ones in the Trash too, so the dialog names each of them first (BUG-223).

## Library and Usage (ERD-014.11)

- Both exist only in Cloud (`user.isSso`). Any other mode shows "not found" for `/library` and has no Usage tab.
- `server/lib/library.ts` reads from the files at that moment whether an image is used. Do not use `unreferenced_since` for that: the cleanup sets it only once a day. Library and Usage take their numbers from the same function, so they never differ. Only the next page and a search reuse what the first page found, for at most 30 seconds (`server/lib/library-references.ts`); call `forgetReferences` after every delete and restore.
- An image names only files that the user may open in the active workspace. When something else uses it, it is "In use" without a name or a number, with the same text as for an older version and for an upload of the last ten minutes (`whyKept` in `src/lib/library.ts`, BUG-225).
- "Delete all" sends no list: the server finds the unused images of every page again. Its answer holds the moment of the delete, and Undo restores exactly what was deleted at that moment.
- Sizes come from `formatBytes` (`src/lib/storage-size.ts`), a limit is drawn with `Meter`, and dates write the month as a word.

## Screens before the app opens (ERD-014.23)

- Login, Cloud sign-in, linking, the required password change, the MCP consent and a failed start are one card: `EntryPage`, `EntryCard` and `EntryForm` in `src/components/entry/`, with `EntryField`, `PasswordField` and `EntrySubmit`. Use the same parts for Setup (ERD-014.4).
- A mistake in one field is the `error` of that field. Everything else is an `EntryProblem` in the card. Neither clears what was typed, and nothing here uses a toast.
- The text of a refusal comes from a code of the server, never from its message or from the address: `login-problems.ts`, `sso-problems.ts` and `start-failure.ts` in `src/lib/`. The server gives a reason such as an inactive Team only after the password was right. A wrong password, an unknown email and a locked account look the same.
- While the browser waits for the first answer it shows `Connecting`, and only after 300 ms. `server-log.ts` names the log file for each system.

## Trash (ERD-014.22)

- `TrashRoute` shows files and Projects in one list; the parts are in `src/components/trash/`. `useTrash` has the list of the page, `src/lib/trash.ts` the filter and every text, and `trashApi` picks the server (`/api/trash`) or the browser of a Guest (`src/lib/guest-trash.ts`), which give the same answers.
- A Project is one row. The files that went with it are in `files` and have no row of their own; the search and the types find them there. A file that was deleted earlier has its own row.
- `lock` from the server says why an item has no buttons. The server checks every item again, and what the user may not touch answers `not_found`.
- The days come from `retention_days` and `deleted_forever_on`, never from a constant.
- On a phone the page has its own bar instead of `MainHeader`, and a tap on a row opens a bottom sheet. There is no selection there.
- After something goes to the Trash or comes back, call `trashChanged()` or `markTrashed()`; the page loads again by itself.

## Appearance (ERD-014.17)

- `AppearanceButton` is the last part of every top bar (`MainHeader`, `PublicHeader`). A new top bar gets one too. There is no page for it in Settings; `openAppearance()` opens the panel from elsewhere, as its row in Search does.
- The theme is in the workspace; accent, font and Reduce effects are in `src/lib/appearance.ts`. All of them stay in the browser. They are attributes on `<html>` that the script in `index.html` sets before the first paint: change the keys and the values in both places.
- Accent changes `--primary` and what belongs to it. Text and icons in the accent are `text-primary`, which has its own value (`--primary-text`), because the blue of a button is too dark for text on a dark surface. The hover of a filled button is `hover:bg-primary-hover`, never an opacity: that makes blue lighter than white text allows. Measure both themes with both accents.
- With Blue, a highlighted menu item is blue with white text and icons. Do not give an item a light background of its own.
- Use `font-sans` and `font-mono`, or `var(--font-app)` and `var(--font-code)`. A font name in a component ignores the choice.
- Under Reduce effects, and on a device that asks for less motion, CSS animations and transitions end after 1 ms, so their end events still come. Motion that code starts asks `reducesMotion()` or uses `scrollBehavior()`; Framer Motion follows `MotionConfig` in `src/main.tsx`.

## Messages

| What happened | Use |
|---|---|
| Something just happened | `notify` in `src/lib/notify.ts`. Never the text of an error object, and nothing for a successful autosave |
| An edit that Undo takes back completely: a table, column, relationship or symbol | `useUndoToast`. Call `forget` on the next edit, because Undo only takes back the last one |
| One file to the Trash | `useMoveToTrash`, with Undo |
| It cannot be undone, or it also changes something for other people | `ConfirmModal`; give `confirmWord` when it deletes data outside this app |
| A state that goes on, such as being offline | `Alert` in the place it is about |

- `useToastPlace` puts messages at the bottom center of the file in use, above its toolbar and beside the right panel. Give a new bar at the bottom of a canvas `data-bottom-bar`, or a message covers it.
- A page with changes that are not stored yet asks with `useLeaveChanges` before it is left.

## Loading

- The name, the project and the tabs show at once. `src/lib/known-files.ts` remembers them from every list that was loaded; pass new lists to `rememberFiles`.
- Use a skeleton when the shape of the content is certain, and `OpeningFile` (a small spinner) when it is not. Both wait 300 ms, so a fast answer does not flash.
- Leave out a number that is not known yet. Zero means that there is none.

## Tests without a browser

`src/lib/testing-react.ts` runs a hook or a component without a DOM: `run`, `step`, `elements` and `text`. Use it for the logic of a screen; the look is checked with screenshots.

## Automatic check

`scripts/ui-classes.test.ts` runs with the other tests and refuses the classes above, text smaller than 12 px and new Radix imports. Its `allowed` lists hold the few exceptions. Lower a number when you remove a use; raise one only when the design system allows that use, and say why next to it.
