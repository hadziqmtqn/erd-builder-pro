import { useLayoutEffect, useState } from 'react';
import { useSonner } from 'sonner';
import { getRightPanel, subscribeRightPanel } from '@/lib/right-panel';
import { findWorkArea, measureToastPlace, type ToastPlace } from '@/lib/toast-place';

const EVENTS = ['pointerup', 'focusin', 'transitionend', 'animationend'] as const;

/** Keeps the messages in the file in use, above its toolbar. It only measures while a message is on screen. */
export function useToastPlace(): ToastPlace | null {
  const { toasts } = useSonner();
  const [place, setPlace] = useState<ToastPlace | null>(null);

  useLayoutEffect(() => {
    if (toasts.length === 0) return;
    let frame = 0;
    const sizes = new ResizeObserver(() => later());
    const update = () => {
      const area = findWorkArea();
      if (area) sizes.observe(area);
      const next = measureToastPlace(area, getRightPanel());
      setPlace(current => current && current.left === next.left && current.width === next.width && current.bottom === next.bottom ? current : next);
    };
    const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); };
    update();
    const unsubscribe = subscribeRightPanel(later);
    window.addEventListener('resize', later);
    EVENTS.forEach(name => document.addEventListener(name, later, true));
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      unsubscribe();
      window.removeEventListener('resize', later);
      EVENTS.forEach(name => document.removeEventListener(name, later, true));
    };
  }, [toasts]);

  return place;
}
