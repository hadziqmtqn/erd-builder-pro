/**
 * BUG-110: a click on the empty part of a note page should put the cursor in the editor. The editor element is only
 * as tall as its text, so a click on the page around or below it landed on a wrapper and the editor stayed unfocused.
 */

/** True when the click landed on a wrapper of the editor (page, padding, empty space), not on the editor or a control. */
export function isBlankAreaClick(target: EventTarget | null, editorDom: Node): boolean {
  const node = target as Node | null;
  return !!node && node !== editorDom && typeof node.contains === 'function' && node.contains(editorDom);
}

type Rect = { left: number; right: number; top: number; bottom: number };

/** Where the cursor goes for a blank-area click: before the text, after it, or at the nearest point on that line. */
export function blankClickFocusPoint(rect: Rect, x: number, y: number): 'start' | 'end' | { left: number; top: number } {
  if (y < rect.top) return 'start';
  if (y >= rect.bottom) return 'end';
  return { left: Math.min(Math.max(x, rect.left + 1), rect.right - 1), top: y };
}
