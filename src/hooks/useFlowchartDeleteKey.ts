import { useEffect, useRef } from 'react';
import { useEditorActive } from '@/contexts/FileSessionContext';

/** Where Delete and Backspace belong to something else than the canvas. */
const OTHER = 'input, textarea, [contenteditable="true"], [data-keyboard-trap], aside, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

/** Delete and Backspace on the canvas. `area` holds the canvas: the panel stays open while the user works elsewhere on the page. */
export function useFlowchartDeleteKey(enabled: boolean, area: HTMLElement | null, onDelete: () => void) {
  const editorActive = useEditorActive();
  const latest = useRef(onDelete);
  latest.current = onDelete;
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.key !== 'Delete' && event.key !== 'Backspace') || event.defaultPrevented || !editorActive()) return;
      const target = event.target as Element | null;
      if (target?.closest?.(OTHER) || (target !== document.body && !area?.contains(target))) return;
      latest.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled, area, editorActive]);
}
