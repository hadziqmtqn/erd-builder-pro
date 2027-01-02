/** Screen rectangles in px, relative to the canvas element (ERD-004). */
export interface PanelRect { x: number; y: number; width: number; height: number }

/** Where the panel of an ERD lies: beside its canvas, in a card below it, or as a sheet over the canvas of a phone. */
export type PanelSide = 'right' | 'bottom' | 'sheet';

export const PANEL_GAP = 10;
export const PANEL_WIDTH = 340;
const PANEL_MAX_WIDTH = 560;
/** The panel never gets wider than this leaves of the canvas beside it. */
const CANVAS_MIN_WIDTH = 480;
const PANEL_MIN_HEIGHT = 180;
const CANVAS_MIN_HEIGHT = 200;
/** The part of the height of the file that a panel below the canvas takes. */
const PANEL_SHARE = 0.46;

/** An area at least this wide has room for the panel beside the canvas; two files next to each other need more each. */
const RIGHT_FROM = 900;
const RIGHT_FROM_IN_SPLIT = 1100;

/** The side follows the width of the area of the file, not of the screen. */
export const panelSide = (areaWidth: number, { isPhone, isSplit }: { isPhone: boolean; isSplit: boolean }): PanelSide =>
  isPhone ? 'sheet' : areaWidth >= (isSplit ? RIGHT_FROM_IN_SPLIT : RIGHT_FROM) ? 'right' : 'bottom';

const clamp = (value: number, min: number, max: number) => Math.round(Math.max(min, Math.min(max, value)));

/** The narrowest and the widest the panel can be made, in an area of this size. `side` decides whether that is its width or its height. */
export const panelLimits = (side: PanelSide, area: { width: number; height: number }) => side === 'right'
  ? { min: PANEL_WIDTH, max: clamp(area.width - PANEL_GAP - CANVAS_MIN_WIDTH, PANEL_WIDTH, PANEL_MAX_WIDTH) }
  : { min: PANEL_MIN_HEIGHT, max: clamp(area.height - PANEL_GAP - CANVAS_MIN_HEIGHT, PANEL_MIN_HEIGHT, Infinity) };

/** The width of a panel on the right, or the height of one below. `wanted` is what the user dragged it to, if anything. */
export function panelSize(side: PanelSide, area: { width: number; height: number }, wanted: number | null): number {
  const { min, max } = panelLimits(side, area);
  return clamp(wanted ?? (side === 'right' ? PANEL_WIDTH : area.height * PANEL_SHARE), min, max);
}

const MARGIN = 16;
/** The toolbar at the bottom of the canvas. */
const TOOLBAR_SPACE = 72;

/**
 * How far the canvas has to move, in px, until `target` is in sight above the toolbar, or above a sheet that covers the
 * lowest `covered` px. A target that does not fit shows its top left part.
 */
export function moveIntoView(target: PanelRect, canvas: { width: number; height: number }, covered = 0): { x: number; y: number } {
  const along = (start: number, size: number, from: number, to: number) => {
    if (start >= from && start + size <= to) return 0;
    if (size > to - from || start < from) return from - start;
    return to - size - start;
  };
  return {
    x: along(target.x, target.width, MARGIN, canvas.width - MARGIN),
    y: along(target.y, target.height, MARGIN, canvas.height - (covered ? covered + MARGIN : TOOLBAR_SPACE)),
  };
}

const overlaps = (a: PanelRect, b: PanelRect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Narrowest area in which every button of the schema preview bar still fits, each on its own line. */
export const REVIEW_BAR_MIN_WIDTH = 176;

/**
 * Width at the right of `pane` that the floating right panel covers, both in window coordinates (BUG-210).
 * 0 when the panel is closed or does not reach this pane, and when it leaves less than the preview bar needs, as on a
 * phone: there is no better place for the bar then.
 */
export function coveredByRightPanel(pane: PanelRect, panel: PanelRect): number {
  if (panel.width === 0 || !overlaps(pane, panel)) return 0;
  return panel.x - pane.x < REVIEW_BAR_MIN_WIDTH ? 0 : pane.x + pane.width - panel.x;
}
