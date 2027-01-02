import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useReactFlow, type Node, type Viewport } from '@xyflow/react';
import type { Entity } from '@/types';
import { keepCanvasCenter } from '@/lib/canvas-resize';
import { fitTables, openingViewport, showsATable } from '@/lib/erd-fit';
import { PANEL_GAP, PANEL_WIDTH, panelSide } from '@/lib/erd-panel-geometry';
import { afterResize, tableRect, type useERDCanvasFocus } from './useERDCanvasFocus';

/** Where the viewer left this file. `forget` makes the next visit start with every table in sight. */
export interface LastView { read: () => Viewport | null; forget?: () => void }

interface ERDFitParams {
  canvasRef: RefObject<HTMLElement | null>;
  /** The element around the canvas and the panel. */
  area: HTMLElement | null;
  camera: ReturnType<typeof useERDCanvasFocus>;
  nodes: Node<Entity>[];
  /** The file is loaded and the panel has its place. */
  isReady: boolean;
  isPhone: boolean;
  lastView?: LastView;
  onMoveEnd?: (event: any, viewport: Viewport) => void;
}

const ZOOM_STEP = 1.2;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 2.5;

/**
 * The view of an ERD (ERD-014.3). It shows every table when the file opens, after Auto Layout and after Fit View, and it
 * keeps doing so while the canvas changes size, until the user moves or zooms the canvas or goes to one table. From then
 * on the view is the user's own: a new size only keeps its middle in the middle, and the next visit starts where the user
 * left it. On a phone a file opens with one readable table instead, until the user asks for all of them with Fit View.
 */
export function useERDFit({ canvasRef, area, camera, nodes, isReady, isPhone, lastView, onMoveEnd }: ERDFitParams) {
  const { getViewport, setViewport } = useReactFlow();
  const { canvasSize, glide, stop } = camera;
  const isAuto = useRef(true);
  const showsAll = useRef(false);
  const isOpened = useRef(false);
  const [isShown, setIsShown] = useState(false);
  const latest = useRef({ nodes, isReady, isPhone, lastView, onMoveEnd });
  latest.current = { nodes, isReady, isPhone, lastView, onMoveEnd };

  const jump = useCallback((viewport: Viewport | null) => {
    if (!viewport) return;
    stop();
    void setViewport(viewport, { duration: 0 });
  }, [setViewport, stop]);
  const fit = useCallback(() => {
    const tables = latest.current.nodes.map(tableRect);
    jump(openingViewport(tables, canvasSize(), latest.current.isPhone && !showsAll.current));
  }, [canvasSize, jump]);

  const open = useCallback(() => {
    const size = canvasSize();
    if (isOpened.current || !latest.current.isReady || latest.current.nodes.length === 0 || size.width === 0) return;
    isOpened.current = true;
    const show = (isFirst: boolean) => {
      if (!isAuto.current) return;
      const tables = latest.current.nodes.map(tableRect);
      const last = isFirst ? latest.current.lastView?.read() ?? null : null;
      const own = last && centredInPane(last, canvasRef.current);
      if (own && showsATable(tables, size, own)) {
        isAuto.current = false;
        jump(own);
      } else fit();
    };
    show(true);
    setIsShown(true);
    // The tables get their real size once they are drawn.
    afterResize(() => show(false));
    setTimeout(() => show(false), 300);
  }, [canvasRef, canvasSize, fit, jump]);

  const hasTables = nodes.length > 0;
  useEffect(open, [open, isReady, hasTables]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!area || !canvas || typeof ResizeObserver === 'undefined') return;
    const measure = () => ({ width: area.clientWidth, height: area.clientHeight, canvas: canvas.clientWidth });
    let size = measure();
    const observer = new ResizeObserver(() => {
      const before = size;
      size = measure();
      if (!isOpened.current) return open();
      // A panel that opens below the canvas changes neither its width nor the area: nothing moves then.
      if (isAuto.current) { if (size.canvas !== before.canvas || size.height !== before.height) fit(); }
      // Not for the panel beside the canvas, which brings its table into view itself.
      else jump(keepCanvasCenter(getViewport(), before, size));
    });
    observer.observe(area);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [area, canvasRef, fit, getViewport, jump, open]);

  /** The user moved the canvas or goes to a table, so this is the view to keep. */
  const userMoved = useCallback(() => { isAuto.current = false; stop(); }, [stop]);
  /** Shows a viewport that the user asked for, and remembers it like a move by hand. */
  const showOwn = useCallback((viewport: Viewport) => {
    latest.current.onMoveEnd?.({ type: 'zoom' }, viewport);
    jump(viewport);
  }, [jump]);

  const zoomBy = useCallback((step: number) => {
    const { x, y, zoom } = getViewport();
    const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom * step));
    const { width, height } = canvasSize();
    isAuto.current = false;
    showOwn({ x: width / 2 - (width / 2 - x) * next / zoom, y: height / 2 - (height / 2 - y) * next / zoom, zoom: next });
  }, [canvasSize, getViewport, showOwn]);
  const zoomIn = useCallback(() => zoomBy(ZOOM_STEP), [zoomBy]);
  const zoomOut = useCallback(() => zoomBy(1 / ZOOM_STEP), [zoomBy]);

  const fitView = useCallback(() => {
    const viewport = fitTables(latest.current.nodes.map(tableRect), canvasSize());
    isAuto.current = showsAll.current = true;
    if (!viewport) return;
    latest.current.onMoveEnd?.({ type: 'fit' }, viewport);
    void glide(viewport);
    latest.current.lastView?.forget?.();
  }, [canvasSize, glide]);

  /** Fits again if the view is not the user's own. False when it is. */
  const refit = useCallback(() => {
    if (!isAuto.current) return false;
    fit();
    return true;
  }, [fit]);

  return { isShown, userMoved, zoomIn, zoomOut, fitView, refit };
}

/**
 * ERD-007.4: a view was framed for the whole page. In split view the file opens with the same middle, so that the tables
 * that were in view are not cut off at the edge of their pane.
 */
function centredInPane(viewport: Viewport, canvas: HTMLElement | null): Viewport {
  const pane = canvas?.closest<HTMLElement>('[data-file-session]');
  const page = pane?.closest<HTMLElement>('[data-file-panes]');
  if (!canvas || !pane || !page || page.clientWidth === pane.clientWidth) return viewport;
  const beside = panelSide(page.clientWidth, { isPhone: false, isSplit: false }) === 'right' ? PANEL_WIDTH + PANEL_GAP : 0;
  return keepCanvasCenter(viewport, { width: page.clientWidth - beside, height: 1 }, { width: canvas.clientWidth, height: 1 }) ?? viewport;
}
