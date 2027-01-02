# Design system

A summary of the owner's design system, which is the official source. [`docs/agents/ui.md`](../agents/ui.md) explains how to use it. The patterns of single screens (editors, DB Client, Notes, Settings and so on) are only in the official version: read the part of your screen there.

## Principles

- **The content fills the screen, tools float above it.** The canvas has no frame. Sidebar, top bar, file row and panels are separate surfaces above it.
- **Shape shows the role.** A capsule for a group of buttons, 10 px corners for one control, 20 px and more for a container.
- **Neutral first.** Color is only for file types, status and the color a user gives a table.
- **Light first.** What is always visible has a solid background. Blur is only for what shows for a moment.
- **Plain words first, the database term in parentheses:** "Block the delete (NO ACTION)". When the plain word is clear, leave the term out: "Required".

## Color

| Token | Used for |
|-------|----------|
| `background` | Window and canvas. A very light gray in the light theme, so that white panels stand out |
| `pane` | What is always visible: sidebar, capsules, right panel |
| `card` | Cards, tables on the canvas, fields |
| `popover` | Menus, dialogs, toasts, tooltips |
| `inset-surface` | A part inside a card or panel, a canvas in split view, a code block |
| `muted`, `secondary` | The row that is pointed at or selected. Translucent, so they fit every background |
| `primary` | One main action per area |
| `success`, `warning`, `info` | Status. Always with a word or an icon; the color only supports it |
| `feature-*` | File types, through `src/lib/file-type-look.ts` |

- Muted text is always `muted-foreground`, without an opacity.
- The color of a table shows only lightly in its header and its icon.
- The dark theme has its own values. A higher layer is lighter: background, panel, menu.

## Text

Geist for the interface, JetBrains Mono for data types and code.

| Text | Size |
|------|------|
| Page title | 28 px |
| Dialog title | 19 px |
| Section title | 17 px |
| Content | 14 px |
| Help text | 13 px |
| Numbers and times in a list | 12 px |
| Column type on a table | 11.5 px, the only text below 12 px |

Weights are 400, 500 and 600. Numbers that are compared use `tabular-nums`. When text does not fit, shorten the words, not the letters.

## Corners

| Class | Size | Used for |
|-------|------|----------|
| `rounded-sm` | 6 px | Checkbox, color mark, keyboard key |
| `rounded-md` | 8 px | 28 px buttons, a tab inside `TabsList` |
| `rounded-lg` | 10 px | 34 px buttons, fields, Select, menu items, sidebar rows |
| `rounded-tile` | 14 px | Tables on the canvas, column list in a panel, choices with a picture |
| `rounded-menu` | 15 px | Menus and lists of choices |
| `rounded-bubble` | 18 px | Toasts, alerts, chat messages, message fields |
| `rounded-xl` | 20 px | Cards and tables of files |
| `rounded-2xl` | 22 px | Sidebar, right panel, a canvas in split view |
| `rounded-3xl` | 28 px | Dialogs and sheets |
| `rounded-full` | Capsule | Capsules and the buttons in them, 42 px buttons, search field, badges |

A corner inside another one is the outer corner minus the space between them.

## Sizes

| Control | Height |
|---------|--------|
| Small button | 28 px |
| Segmented tab | 32 px |
| Button, field, Select, sidebar row | 34 px |
| Row of a column or a list in a panel | 38 px |
| Main button of a page, confirm button | 42 px |
| Row in a table of files | 48 px |
| Everything that is touched | At least 44 px |

Space: 12 px from the window to a capsule or the right panel and 10 px to the sidebar, 8 px between capsules, 10 px between surfaces, 20 px between cards, 24 px inside a dialog. Use space before you use a line.

## Depth

| Layer | Content | Look |
|-------|---------|------|
| Panel | Sidebar, capsules, right panel | `bg-pane`, `border-pane-line`, `shadow-pane` |
| Card | Content of a page | `bg-card`, `border-border`, `shadow-card` |
| Floating | Menus, lists of choices, notifications, comment cards | `popover` at 90 %, 16 px blur, `shadow-float` |

Dialogs, toasts and tooltips also have `shadow-float`, but a solid background. A table on the canvas never has a shadow or blur. There is no card inside a card: use `inset-surface`.

## Motion

- Animate only `transform` and `opacity`, and name what changes: `transition-colors`, never `transition-all`.
- 140 ms for a button color, 150 ms for a menu, 180 ms for a dialog, 200 to 240 ms for the sidebar. Something that appears grows from 97 %, not from zero.
- Nothing keeps moving except a spinner and a skeleton, and everything stops when the user asks for less motion.

## Icons

Lucide with a 1.5 stroke: 18 px in the sidebar and in capsules, 17 px in buttons, 15 px in small buttons, 20 px on a phone. One icon has one meaning. The icon of a file type in a list is on a 30 px tile with 13 % of its color.

## Components

- **Button.** One `default` button per area, `outline` next to it, `ghost` inside a capsule. `destructive` is only for deleting. Sizes: `sm` 28 px, default 34 px, `lg` 42 px, `touch` 44 px. A button with only an icon has an `aria-label` and a tooltip.
- **Field.** The label is always visible above the field. A placeholder is only an example. An error is directly below the field and says what is wrong, then how to fix it.
- **Select** for 4 to 10 fixed choices, never the browser's `<select>`. Two or three short choices are a radio group that looks like tabs; a longer list that needs a search is a combobox. The list opens below the field.
- **Checkbox** to choose several things, a radio button to choose one. **Switch** when the change applies at once. The whole row can be clicked.
- **Menu** for actions that are used rarely. An action of nearly every session, such as Export, is never only in a menu. Delete is last, behind a line. A right click opens the same menu as the three dots.
- **Dialog** only for a task of its own, such as Export or Settings. Changing a table, relationship, symbol or color is done in a panel. Buttons name the action, not "OK" or "Yes".
- **Confirmation** only when there is no Undo or when other people are affected. The title is a question with the name of the thing, and the buttons repeat its verb. Never use `window.confirm`.
- **Toast** for something that happened, **alert** for a state that lasts. Both are neutral, with the color only in the icon. A successful autosave shows no toast. Never show `error.message`.
- **Tabs** change the content below them, not the page: at most 3 in a panel and 6 on a page. They never scroll sideways.
- **Table.** The name is the first column and takes the space that is left. Cells are one line. Dates are relative for 7 days, then `24 Dec 2026`.
- **Tooltip.** Only for a name or extra help. What the user has to read is on the screen.
- **Skeleton** only for the first load and only when the shape of the content is known. It appears after 300 ms and is replaced by a message with "Try again" when loading fails.
- **Badge.** At most two words, and never a button.
- **Avatar.** The same person has the same color everywhere. The name is written next to it.

## Tablet and phone

| Width | Layout |
|-------|--------|
| Below 768 px | Phone. No tabs, the sidebar is a drawer, panels are sheets from below |
| 768 to 1023 px | Upright tablet. Sidebar closed, one file, panel below the canvas |
| 1024 to 1279 px | Tablet on its side or small laptop. Sidebar closed, split view available |
| 1280 px and more | Desktop. Sidebar open, 256 px |

- Touch sizes follow the pointer (`pointer-coarse:`), not the width, so a small laptop with a mouse stays compact.
- Nothing shows only when it is pointed at, because a touch screen has no pointer.
- Text in a field is 16 px on a touch screen, or Safari on an iPad zooms in by itself.

## Words

- Table, column and relationship, not entity, field and edge. "Required", not "Not null".
- "Saved", "Saving" and "Not saved" are always about the database, never about the browser.
- "Restore" for versions and for the Trash. "Delete forever" only in the Trash.
- "View only", not "Read-only". "Version history", not "Revisions".
- "Allow once" and "Reject" answer a request of an AI agent. "Allow access" and "Deny" are only for the MCP sign-in.
