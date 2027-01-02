import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { PANEL_GAP, panelLimits, panelSide, panelSize } from '@/lib/erd-panel-geometry';

const KEY_STEP = 20;
/** What the user dragged the panel to, while this page is open: every ERD of it then gets the same size. */
const wantedSizes: { right: number | null; bottom: number | null } = { right: null, bottom: null };

interface Area { element: HTMLElement; width: number; height: number; /** The height of the file row, which a panel on the right also lies beside. */ row: number }

/** The row of this file, when its panel can lie beside it: one file on the page, on a canvas of its own. */
function rowBeside(area: HTMLElement): HTMLElement | null {
  const box = area.closest<HTMLElement>('[data-file-box="canvas"]:not([data-split])');
  const row = box?.previousElementSibling;
  return row instanceof HTMLElement && row.matches('[data-file-row]') ? row : null;
}

/**
 * Where the panel of an ERD lies and how large it is (ERD-014.3). Put `setArea` on the element around the canvas and the
 * panel. Only classes and sizes change with the side, so the panel keeps its elements and with them any text that is
 * being typed (BUG-188).
 */
export function useERDPanelPlace({ isOpen, isPhone, isSplit }: { isOpen: boolean; isPhone: boolean; isSplit: boolean }) {
  const [element, setArea] = useState<HTMLElement | null>(null);
  const [area, setSize] = useState<Area | null>(null);
  const [wanted, setWanted] = useState(wantedSizes);

  useLayoutEffect(() => {
    if (!element) return;
    const row = rowBeside(element);
    const measure = () => setSize({ element, width: element.offsetWidth, height: element.offsetHeight, row: row?.offsetHeight ?? 0 });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element, { box: 'border-box' });
    if (row) observer.observe(row, { box: 'border-box' });
    return () => observer.disconnect();
  }, [element, isSplit]);

  const side = panelSide(area?.width ?? Infinity, { isPhone, isSplit });
  const size = area && side !== 'sheet' ? panelSize(side, area, wanted[side]) : 0;
  const beside = isOpen && side === 'right' ? size + PANEL_GAP : 0;

  // The file row ends where the panel begins, and the canvas goes on behind the panel (`src/index.css`).
  useLayoutEffect(() => {
    const row = element && rowBeside(element);
    const canvas = element?.querySelector<HTMLElement>('.file-canvas');
    if (!row || !canvas || !beside) return;
    // Not on an element around both: every table would get its style again.
    for (const { style } of [row, canvas]) style.setProperty('--file-panel-w', `${beside}px`);
    return () => { for (const { style } of [row, canvas]) style.removeProperty('--file-panel-w'); };
  }, [element, beside, isSplit]);

  const resize = useCallback((next: number | null) => {
    if (!area || side === 'sheet') return;
    wantedSizes[side] = next === null ? null : panelSize(side, area, next);
    setWanted({ ...wantedSizes });
  }, [area, side]);

  const dragRef = useRef<{ at: number; size: number } | null>(null);
  const positionOf = (event: PointerEvent) => side === 'right' ? event.clientX : event.clientY;
  const limits = area && side !== 'sheet' ? panelLimits(side, area) : null;
  const grip = limits && {
    role: 'separator',
    tabIndex: 0,
    'aria-label': 'Resize panel',
    'aria-orientation': side === 'right' ? 'vertical' as const : 'horizontal' as const,
    'aria-valuenow': size,
    'aria-valuemin': limits.min,
    'aria-valuemax': limits.max,
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      dragRef.current = { at: positionOf(event), size };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (dragRef.current) resize(dragRef.current.size + dragRef.current.at - positionOf(event));
    },
    onPointerUp: () => { dragRef.current = null; },
    onPointerCancel: () => { dragRef.current = null; },
    onDoubleClick: () => resize(null),
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const [larger, smaller] = side === 'right' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
      if (event.key !== larger && event.key !== smaller) return;
      event.preventDefault();
      resize(size + (event.key === larger ? KEY_STEP : -KEY_STEP));
    },
  };

  return { setArea, side, size, grip, beside, above: area?.row ?? 0, isMeasured: area !== null };
}
export type ERDPanelPlace = ReturnType<typeof useERDPanelPlace>;
