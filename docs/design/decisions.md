# Approved redesign decisions

A summary of the owner's audit document, which is the official source. [`docs/agents/ui.md`](../agents/ui.md) explains how to use it.

One rule holds for every screen: **left to move around, center to draw, right to edit.**

## Approved

Editor and files

- The header shows the files used last, as many as fit. The others are in one list.
- Comments, Share, Export and Actions move from the header to the file row.
- The list of changes moves from the top of the canvas to the Review panel, for all of its sources.
- In split view each panel is below its own canvas, not on the right.
- An upright tablet and a phone have no split view. The tablet shows one file with the panel below the canvas, the phone uses a detail sheet.
- The sidebar closes by itself when two files are open. Pointing at its icon shows a preview, a click opens it again.
- On large screens the header keeps its height, 42 px capsules, also with the sidebar open.
- Names of tables and columns that do not fit are cut in the middle, not at the end.
- Connection points show only on the row that is pointed at.
- Deleting a table, column, relationship or symbol asks nothing. A toast offers Undo.
- Toasts move from the top center to the bottom center, so that they do not cover the tabs and Export.
- A comment that is not sent yet becomes a draft on the same device.

Projects, sidebar and Dashboard

- The project page shows a table. Cards are an option.
- Files pinned in the sidebar are personal. Other Team members do not see them.
- The sponsor card shows only on the Dashboard, is small and is labeled "Sponsor".
- Templates are released together with the new start screen.

Access and settings

- "Ask to edit" sends a request to the creator of the project and the Managers.
- The Instance Administration menu goes away. Its content moves to Settings, Users and teams, without an Invitations tab.
- In Cloud, "Manage account & billing" moves from the sidebar to Settings, below the Team name, together with Usage.
- A profile photo is optional, is stored in the database and is visible to members of the same Team. Self-host comes first.

DB Client and Library

- The Database Accounts panel goes away. Connections are chosen, added, changed and deleted in the New DB Client dialog.
- The Library shows cards. A list is an option.

Foundation

- Three status tokens (`success`, `warning`, `info`) and one file type token for the DB Client are added to `src/index.css`.
- Three grays of the light theme become slightly darker, so that help text and focus marks are easier to read.

## Not approved yet

Do not build these before the owner approves them.

- The name of the creator on a public link ("Shared by").
- Version history in a panel of its own instead of the Review panel.
- Restoring an old version without a question, with Undo.
- Trash as one list without tabs, and Empty Trash in Self-host.
- Hiding the Excalidraw library until its content can be saved, and comments in Drawings.

## Corrections to older versions of the mockup

- A link that was turned off shows the same page as a file that does not exist, so that an outsider does not learn that the file is there.
- The card of an AI agent's request is over the canvas, to the left of the panel, not in the place of the toasts.
- Deleting rows in a production or protected database asks the user to type the database name. The app never fills it in.
- MySQL runs structure changes one by one without a transaction, so the result shows which changes were applied and which failed.
- A password has at least 8 characters.
- "An agent can never delete files", not "anything": an agent can propose to delete a table or a column.
