import { useCallback, useRef, type RefObject } from 'react';
import { useReactFlow, type Node, type Viewport } from '@xyflow/react';
import type { Entity } from '@/types';
import { reducesMotion } from '@/lib/appearance';
import { tableSize } from '@/lib/erd-geometry';
import { moveIntoView, type PanelRect } from '@/lib/erd-panel-geometry';
import { showTable } from '@/lib/erd-fit';

const MOVE_MS = 400;
// Glide to the target, or jump straight there when the viewer asked for reduced motion.
const moveDuration = () => reducesMotion() ? 0 : MOVE_MS;

export const tableRect = (node: Node<Entity>): PanelRect => ({ ...node.position, ...tableSize(node) });
/** After the canvas got its new size and the code that watches that size has run. */
export const afterResize = (run: () => void) => requestAnimationFrame(() => requestAnimationFrame(run));

/** Camera moves of one canvas. They start from the size of the canvas as it is now. `rectOf` must be stable. */
export function useERDCanvasFocus(canvasRef: RefObject<HTMLElement | null>, rectOf: (node: Node<any>) => PanelRect = tableRect) {
  const { getNodes, getViewport, setViewport } = useReactFlow();

  const canvasSize = useCallback(() => ({ width: canvasRef.current?.clientWidth ?? 0, height: canvasRef.current?.clientHeight ?? 0 }), [canvasRef]);
  const rects = useCallback((ids: string[]) => getNodes().filter(({ id }) => ids.includes(id)).map(rectOf), [getNodes, rectOf]);

  // A glide that was followed by another move must not land anymore.
  const moveRef = useRef(0);
  const stop = useCallback(() => { moveRef.current++; }, []);
  const glide = useCallback(async (target: Viewport) => {
    const move = ++moveRef.current;
    const duration = moveDuration();
    // Not `await setViewport(...)`: a re-render during the glide interrupts it and that promise never settles.
    // Wait the glide out, then land on the target if it was cut short.
    void setViewport(target, { duration });
    if (!duration) return;
    await new Promise(resolve => window.setTimeout(resolve, duration + 50));
    if (move !== moveRef.current) return;
    const now = getViewport();
    if (Math.abs(now.x - target.x) > 1 || Math.abs(now.y - target.y) > 1 || Math.abs(now.zoom - target.zoom) > 0.001) await setViewport(target);
  }, [getViewport, setViewport]);

  /** Moves the canvas as little as needed until the tables are in sight. The zoom stays. `covered` is the height that a sheet hides. */
  const reveal = useCallback((ids: string[], covered = 0) => {
    const { x, y, zoom } = getViewport();
    const { width, height } = canvasSize();
    const tables = rects(ids).map(rect => ({ x: rect.x * zoom + x, y: rect.y * zoom + y, width: rect.width * zoom, height: rect.height * zoom }));
    if (tables.length === 0 || width === 0) return;
    const left = Math.min(...tables.map(table => table.x)), top = Math.min(...tables.map(table => table.y));
    const shift = moveIntoView({
      x: left, y: top,
      width: Math.max(...tables.map(table => table.x + table.width)) - left,
      height: Math.max(...tables.map(table => table.y + table.height)) - top,
    }, { width, height }, covered);
    if (shift.x || shift.y) void glide({ x: x + shift.x, y: y + shift.y, zoom });
  }, [canvasSize, getViewport, glide, rects]);

  /** Puts one table in the middle, large enough to read. */
  const goTo = useCallback((id: string, covered = 0) => {
    const [table] = rects([id]);
    const { width, height } = canvasSize();
    if (table && width > 0) void glide(showTable(table, { width, height }, getViewport().zoom, covered));
  }, [canvasSize, getViewport, glide, rects]);

  return { reveal, goTo, glide, stop, canvasSize, rects, rectOf };
}
