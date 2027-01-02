export interface Box { left: number; right: number; top: number; bottom: number }
export interface ToastPlace { left: number; width: number; bottom: number }

/** The space between a message and the bar below it. */
const ABOVE_BAR = 10;
/** A message is at least this wide, so a narrower place is no place. */
const MIN_WIDTH = 288;
export const NARROW_SCREEN = 600;

/**
 * Where the messages go: at the bottom of the work area, in its middle, above what lies there, such as a toolbar, and
 * beside the right panel, never over it. All boxes and the result are in pixels of the window.
 */
export function placeToasts(area: Box, bars: Box[], panel: Box | null, screen: { width: number; height: number }): ToastPlace {
  const gap = screen.width < NARROW_SCREEN ? 10 : 12;
  const left = Math.max(0, area.left) + gap;
  const end = Math.min(screen.width, area.right) - gap;
  // On a phone the panel covers the whole page, and then there is no place beside it.
  const beside = panel && panel.left < end && panel.right > left ? panel.left - gap : end;
  const right = beside - left >= MIN_WIDTH ? beside : end;
  const bottom = Math.min(screen.height, area.bottom);
  const half = area.top + (bottom - area.top) / 2;
  const tops = bars.filter(bar => bar.top > half && bar.top < bottom && bar.right > left && bar.left < right).map(bar => bar.top - ABOVE_BAR);
  return { left: Math.round(left), width: Math.round(right - left), bottom: Math.round(screen.height - Math.min(bottom - gap, ...tops)) };
}

const isShown = (element: Element) => element.getClientRects().length > 0;
const firstShown = (root: ParentNode, selector: string) => [...root.querySelectorAll(selector)].find(isShown);
/** Bars of this app carry `data-bottom-bar`; the other one is the toolbar of a drawing on a phone. */
const BARS = '[data-bottom-bar], .App-bottom-bar';

/** The part of the page that the messages belong to: the file in use, or the page. With a dialog open it is the screen. */
export function findWorkArea(): Element | null {
  if (firstShown(document, '[data-slot="dialog-content"], [data-slot="alert-dialog-content"]')) return null;
  const file = firstShown(document, '[data-file-session][data-active="true"] [data-file-box]') ?? firstShown(document, '[data-file-box]');
  return (file && firstShown(file, '.react-flow')) ?? file ?? firstShown(document, 'main') ?? null;
}

export function measureToastPlace(area: Element | null, panel: HTMLElement | null): ToastPlace {
  const screen = { width: window.innerWidth, height: window.innerHeight };
  if (!area) return placeToasts({ left: 0, top: 0, right: screen.width, bottom: screen.height }, [], null, screen);
  const bars = [...document.querySelectorAll(BARS)].filter(isShown).map(bar => bar.getBoundingClientRect());
  return placeToasts(area.getBoundingClientRect(), bars, panel && isShown(panel) ? panel.getBoundingClientRect() : null, screen);
}
