import type { Viewport } from '@xyflow/react';
import type { PanelRect } from './erd-panel-geometry';

interface Size { width: number; height: number }

/** The space around the tables: the toolbar lies at the bottom of the canvas. */
const SPACE = { top: 28, bottom: 84, side: 20 };
/** Lines go around the outer tables. */
const LINE_SPACE = 34;
const MAX_ZOOM = 1.1;
/** The `minZoom` of the canvas. */
const MIN_ZOOM = 0.1;
/** Below this zoom the columns of a table cannot be read on a phone. */
const READABLE_ZOOM = 0.6;
const ONE_TABLE_ZOOM = 0.94;

const boundsOf = (tables: PanelRect[]): PanelRect => {
  const left = Math.min(...tables.map(({ x }) => x)), top = Math.min(...tables.map(({ y }) => y));
  return {
    x: left, y: top,
    width: Math.max(...tables.map(({ x, width }) => x + width)) - left,
    height: Math.max(...tables.map(({ y, height }) => y + height)) - top,
  };
};

const centred = (bounds: PanelRect, canvas: Size, zoom: number): Viewport => ({
  x: canvas.width / 2 - (bounds.x + bounds.width / 2) * zoom,
  y: SPACE.top + (canvas.height - SPACE.top - SPACE.bottom) / 2 - (bounds.y + bounds.height / 2) * zoom,
  zoom,
});

/** The viewport that shows every table above the toolbar. `null` without tables, or while the canvas has no size. */
export function fitTables(tables: PanelRect[], canvas: Size): Viewport | null {
  if (tables.length === 0 || canvas.width <= 0 || canvas.height <= 0) return null;
  const bounds = boundsOf(tables);
  const width = bounds.width + (tables.length > 1 ? 2 * LINE_SPACE : 0);
  const zoom = Math.min((canvas.width - 2 * SPACE.side) / width, (canvas.height - SPACE.top - SPACE.bottom) / bounds.height);
  return centred(bounds, canvas, Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom)));
}

/**
 * How a file opens. On a phone all tables together would mostly be too small to read, so there it shows the one in the
 * middle; Fit View shows the others.
 */
export function openingViewport(tables: PanelRect[], canvas: Size, isPhone: boolean): Viewport | null {
  const all = fitTables(tables, canvas);
  if (!all || !isPhone || all.zoom >= READABLE_ZOOM) return all;
  const { x, y, width, height } = boundsOf(tables);
  const distance = (table: PanelRect) => Math.hypot(table.x + table.width / 2 - x - width / 2, table.y + table.height / 2 - y - height / 2);
  const middle = tables.reduce((best, table) => distance(table) < distance(best) ? table : best);
  const shown = centred(middle, canvas, Math.min(ONE_TABLE_ZOOM, (canvas.width - 2 * SPACE.side) / middle.width));
  // The name of a table that is higher than the canvas stays in sight.
  return middle.height * shown.zoom > canvas.height - SPACE.top - SPACE.bottom ? { ...shown, y: SPACE.top - middle.y * shown.zoom } : shown;
}

const WORKING_ZOOM = 0.9;

/** One table in the middle of the part of the canvas that no sheet covers, at the top if it is higher than that part. The zoom only goes up. */
export function showTable({ x, y, width, height }: PanelRect, canvas: Size, currentZoom: number, covered = 0): Viewport {
  const zoom = Math.max(currentZoom, WORKING_ZOOM);
  const room = canvas.height - SPACE.top - (covered ? covered + SPACE.side : SPACE.bottom);
  return {
    x: canvas.width / 2 - (x + width / 2) * zoom,
    y: SPACE.top + Math.max(0, (room - height * zoom) / 2) - y * zoom,
    zoom,
  };
}

/** Whether any table can be seen. A viewport of another screen size may show an empty part of the canvas. */
export const showsATable = (tables: PanelRect[], canvas: Size, { x, y, zoom }: Viewport): boolean => tables.some(table =>
  table.x * zoom + x < canvas.width && (table.x + table.width) * zoom + x > 0
  && table.y * zoom + y < canvas.height && (table.y + table.height) * zoom + y > 0);
