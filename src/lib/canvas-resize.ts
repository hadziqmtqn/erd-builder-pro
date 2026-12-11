export type CanvasViewport = { x: number; y: number; zoom: number };
export type CanvasSize = { width: number; height: number };

/**
 * ERD-007.4: when the area around a canvas changes size (split view opens or closes, the divider moves, the sidebar
 * folds), React Flow keeps the top-left corner still, so the tables that were in the middle slide off to one side.
 * This keeps the point that was in the middle of the old area in the middle of the new one. A first measurement
 * (from zero) or no change returns null.
 */
export function keepCanvasCenter(viewport: CanvasViewport, before: CanvasSize, after: CanvasSize): CanvasViewport | null {
  if (!before.width || !before.height || !after.width || !after.height) return null;
  const dx = (after.width - before.width) / 2;
  const dy = (after.height - before.height) / 2;
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return null;
  return { x: viewport.x + dx, y: viewport.y + dy, zoom: viewport.zoom };
}
