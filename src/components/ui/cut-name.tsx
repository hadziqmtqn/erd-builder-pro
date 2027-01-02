import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent, type PointerEvent } from 'react';
import { Tooltip, TooltipContent } from '@/components/ui/tooltip';
import { nameParts } from '@/lib/name-parts';
import { cn } from '@/lib/utils';

/**
 * A name on one line. When it does not fit, its middle is left out, so the last word stays readable. The full name is in
 * the page for a screen reader, and in a tooltip where an element around it uses `useCutNameTip`.
 */
export function CutName({ name, tip = name, className }: { name: string; tip?: string | null; className?: string }) {
  const [start, end] = nameParts(name);
  return (
    <span data-name-tip={tip ?? undefined} className={cn('flex min-w-0', className)}>
      <span data-name-part className="overflow-hidden text-ellipsis whitespace-pre">{start}</span>
      {end && <span className="shrink-0 whitespace-pre">{end}</span>}
    </span>
  );
}

const DELAY_MS = 400;
const isCut = (owner: Element) => [...owner.querySelectorAll('[data-name-part]')].some(part => part.scrollWidth > part.clientWidth);

/**
 * One tooltip for every `CutName` inside an element, because a canvas can hold thousands of them. Spread `props` on that
 * element and render `tip` in it. It only shows for a name that is really cut off: after 400 ms, or at once when its row
 * gets the focus from the keyboard. Touch has no tooltip. `data-name-tips` on an element around the names says at which side
 * it lies: in a list that is `left`, beside the row, so that it does not cover the next one.
 */
export function useCutNameTip() {
  const [shown, setShown] = useState<{ owner: Element; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hide = useCallback(() => { clearTimeout(timer.current); setShown(null); }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

  const props = useMemo(() => {
    const show = (owner: Element | null | undefined, delay: number) => {
      hide();
      const text = owner?.getAttribute('data-name-tip');
      if (!owner || !text || !isCut(owner)) return;
      timer.current = setTimeout(() => { if (owner.isConnected) setShown({ owner, text }); }, delay);
    };
    return {
      onPointerOver: (event: PointerEvent) => {
        if (event.pointerType === 'touch' || event.buttons > 0) return;
        show((event.target as Element).closest('[data-name-tip]'), DELAY_MS);
      },
      onPointerOut: hide,
      onPointerDown: hide,
      onFocus: (event: FocusEvent) => {
        if (event.target.matches(':focus-visible')) show(event.target.closest('[data-name-tip]') ?? event.target.querySelector('[data-name-tip]'), 0);
      },
      onBlur: hide,
    };
  }, [hide]);

  const side = (shown?.owner.closest('[data-name-tips]')?.getAttribute('data-name-tips') ?? 'top') as 'left' | 'top' | 'bottom';
  const tip = shown && (
    <Tooltip open>
      <TooltipContent anchor={shown.owner} side={side} sideOffset={side === 'left' ? 16 : 6} className="pointer-events-none max-w-md break-all">{shown.text}</TooltipContent>
    </Tooltip>
  );
  return { props, tip };
}
