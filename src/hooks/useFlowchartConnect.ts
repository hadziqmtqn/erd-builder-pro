import { useCallback, useEffect, useState } from 'react';
import { useEditorActive } from '@/contexts/FileSessionContext';

interface FlowchartConnectParams {
  /** Connects two symbols and gives the id of the connector, or null when it could not. */
  connect: (source: string, target: string) => string | null;
  /** Makes room before the symbols are chosen. */
  onStart: () => void;
  onConnected: (connectorId: string) => void;
  canConnect: boolean;
}

/** Connects two symbols with two clicks. Drawing a line from one to the other needs a mouse, this does not. */
export function useFlowchartConnect({ connect, onStart, onConnected, canConnect }: FlowchartConnectParams) {
  const editorActive = useEditorActive();
  /** `from` is null until the first symbol is chosen. */
  const [linking, setLinking] = useState<{ from: string | null } | null>(null);
  const stop = useCallback(() => setLinking(null), []);
  const start = (from: string | null = null) => { onStart(); setLinking({ from }); };
  const toggle = () => linking ? stop() : start();

  /** Uses a click on a symbol. False when nothing is being connected. */
  const choose = (id: string) => {
    if (!linking) return false;
    if (!linking.from) { setLinking({ from: id }); return true; }
    const connectorId = connect(linking.from, id);
    if (connectorId) onConnected(connectorId);
    if (connectorId || linking.from !== id) stop();
    return true;
  };

  useEffect(() => { if (!canConnect) stop(); }, [canConnect, stop]);
  const isLinking = linking !== null;
  useEffect(() => {
    if (!isLinking) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !editorActive()) return;
      if ((event.target as Element | null)?.closest?.('[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]')) return;
      event.preventDefault();
      stop();
    };
    // Before the tooltip of the Connect button, which keeps Esc to itself.
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isLinking, editorActive, stop]);

  return { linking, start, toggle, stop, choose };
}
