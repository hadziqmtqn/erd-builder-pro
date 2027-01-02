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
- On a touch screen default and large buttons, text fields, selects, tab bars and menu rows are 44 px high (`pointer-coarse:` in `src/components/ui`). For the smaller buttons `src/index.css` enlarges the tap area to 44 px without changing their size, except a button that holds or is inside another control. Do not remove `position: relative` or use `::before` and `::after` of a button for something else. A button that lies over another button needs a `z-index`, and a bar of buttons that scrolls sideways needs `overflow-y-hidden`, or it also moves up and down.

## Automatic check

`scripts/ui-classes.test.ts` runs with the other tests and refuses the classes above, text smaller than 12 px and new Radix imports. Its `allowed` lists hold the few exceptions. Lower a number when you remove a use; raise one only when the design system allows that use, and say why next to it.
