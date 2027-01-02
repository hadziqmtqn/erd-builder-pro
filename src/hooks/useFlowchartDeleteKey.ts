import { useEffect, useRef } from 'react';
import { useEditorActive } from '@/contexts/FileSessionContext';

/** Where Delete and Backspace belong to something else than the canvas. */
const OTHER = 'input, textarea, [contenteditable="true"], [data-keyboard-trap], aside, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

/** Delete and Backspace on the canvas. */
export function useFlowchartDeleteKey(enabled: boolean, onDelete: () => void) {
  const editorActive = useEditorActive();
  const latest = useRef(onDelete);
  latest.current = onDelete;
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.key !== 'Delete' && event.key !== 'Backspace') || event.defaultPrevented || !editorActive()) return;
      if ((event.target as Element | null)?.closest?.(OTHER)) return;
      latest.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled, editorActive]);
}
