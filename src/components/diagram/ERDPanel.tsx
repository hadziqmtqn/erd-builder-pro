import { useCallback, type ReactNode, type RefObject } from 'react';
import { useCutNameTip } from '@/components/ui/cut-name';
import type { ERDPanelPlace } from '@/hooks/useERDPanelPlace';
import { useRightPanelInset } from '@/hooks/useRightPanelInset';
import { PANEL_GAP } from '@/lib/erd-panel-geometry';
import { cn } from '@/lib/utils';

/** `transform-gpu`: without a layer of its own, WebKit sometimes let the tables behind a sheet show through (BUG-112). */
const PLACES = {
  right: 'absolute right-0 bottom-0 z-20 rounded-2xl border border-pane-line shadow-pane',
  bottom: 'relative mt-2.5 shrink-0 rounded-2xl border border-pane-line pt-2.5 shadow-pane',
  sheet: 'absolute inset-x-0 bottom-0 z-20 h-[54%] transform-gpu rounded-t-2xl border-t border-pane-line pt-2.5 shadow-float',
};

/** The one panel of an ERD: beside its canvas, below it, or as a sheet on a phone. Only its classes follow the place. */
export function ERDPanel({ label, place, panelRef, children }: { label: string; place: ERDPanelPlace; panelRef: RefObject<HTMLElement | null>; children: ReactNode }) {
  const { side, size, above, grip } = place;
  const names = useCutNameTip();
  const { ref, inset } = useRightPanelInset();
  const setPanel = useCallback((element: HTMLElement | null) => { panelRef.current = element; ref(element); }, [panelRef, ref]);
  return (
    <aside
      ref={setPanel}
      aria-label={label}
      data-side={side}
      className={cn('@container/panel nowheel nodrag flex flex-col overflow-hidden bg-pane text-foreground', PLACES[side])}
      style={side === 'right' ? { width: size, top: -above } : side === 'bottom' ? { height: size, marginRight: inset ? inset + PANEL_GAP : undefined } : undefined}
      {...names.props}
    >
      {grip ? (
        <div
          {...grip}
          className={cn(
            'group/grip absolute z-30 flex touch-none items-center justify-center outline-none',
            side === 'right' ? 'inset-y-0 left-0 w-2 cursor-col-resize pointer-coarse:w-4' : 'inset-x-0 top-0 h-2.5 cursor-row-resize pointer-coarse:h-4',
          )}
        >
          <span className={cn(
            'rounded-full bg-track group-hover/grip:bg-muted-foreground group-focus-visible/grip:bg-ring',
            side === 'right' ? 'h-9 w-1 opacity-0 group-hover/grip:opacity-100 group-focus-visible/grip:opacity-100' : 'h-1 w-9',
          )} />
        </div>
      ) : <span aria-hidden="true" className="absolute top-1.5 left-1/2 h-1 w-9 -translate-x-1/2 rounded-full bg-border" />}
      {children}
      {names.tip}
    </aside>
  );
}
