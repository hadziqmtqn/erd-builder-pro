# UI components and theme

Read this before you change `src/components/ui/`, the styling of a control, or the theme.

- The components in `src/components/ui/` are Base UI, not Radix (only `hover-card.tsx` is Radix). They set `data-checked`, `data-unchecked` and `data-disabled`, never `data-state`, and a switch or checkbox is a `<span>`, which is never `:disabled`. Write `data-checked:` and `data-disabled:`; a class for a state that does not exist fails silently.
- The workspace has `theme` (`light`, `dark` or `system`) and `resolvedTheme` (`light` or `dark`). Pass `resolvedTheme` to Excalidraw, React Flow and CodeMirror, which do not read the `dark` class on `<html>`.
- `index.html` sets the `dark` class before React starts, from the localStorage key `erd-builder-theme`. Keep it in step with the theme code of the app, or the page flashes in the wrong theme.
- Use the CSS variables of the theme (`var(--popover)`, `var(--popover-foreground)`, `var(--edge-color)`) in style objects for the ERD canvas and for edge labels, never a fixed color. Flowchart edges are different: each one stores its own color, which the user can change.
