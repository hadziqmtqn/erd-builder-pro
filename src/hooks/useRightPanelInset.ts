import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { coveredByRightPanel } from '@/lib/erd-panel-geometry';
import { getRightPanel, subscribeRightPanel } from '@/lib/right-panel';

/**
 * How many px at the right of a pane the app-wide right panel covers. Give `ref` to a direct child of the pane.
 * The panel floats over the panes, so only the child that has to stay clear of it moves (BUG-210).
 */
export function useRightPanelInset() {
  const [child, ref] = useState<HTMLElement | null>(null);
  const panel = useSyncExternalStore(subscribeRightPanel, getRightPanel, () => null);
  const [inset, setInset] = useState(0);

  useLayoutEffect(() => {
    const pane = child?.parentElement;
    if (!pane || !panel) {
      setInset(0);
      return;
    }
    const measure = () => {
      // `offsetLeft` is where the panel comes to rest. Its rectangle on screen is still moving while it slides in.
      setInset(coveredByRightPanel(pane.getBoundingClientRect(), {
        x: panel.offsetLeft, y: panel.offsetTop, width: panel.offsetWidth, height: panel.offsetHeight,
      }));
    };
    measure();
    // A closed panel is hidden, which also counts as a change of its size.
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    observer.observe(panel);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [child, panel]);

  return { ref, inset };
}
