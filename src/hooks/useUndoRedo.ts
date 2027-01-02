import { useCallback, useRef, useState } from 'react';
import { Node, Edge } from '@xyflow/react';

export type HistoryState = {
  nodes: Node<any>[];
  edges: Edge[];
};

/** `onChange` runs before every edit, Undo and Redo, and when the history is emptied for another file. */
export function useUndoRedo(onChange?: () => void) {
  const pastRef = useRef<HistoryState[]>([]);
  const futureRef = useRef<HistoryState[]>([]);
  const [, forceUpdate] = useState(0);

  const takeSnapshot = useCallback((nodes: Node<any>[], edges: Edge[]) => {
    onChange?.();
    const snapshot: HistoryState = {
      nodes: JSON.parse(JSON.stringify(nodes.map(node => ({ ...node, dragging: false })))),
      edges: JSON.parse(JSON.stringify(edges)),
    };
    pastRef.current = [...pastRef.current, snapshot];
    if (pastRef.current.length > 50) {
      pastRef.current = pastRef.current.slice(1);
    }
    futureRef.current = [];
    forceUpdate((n) => n + 1);
  }, [onChange]);

  const undo = useCallback((currentNodes: Node<any>[], currentEdges: Edge[]) => {
    if (pastRef.current.length === 0) return null;
    onChange?.();

    const previous = pastRef.current[pastRef.current.length - 1];
    pastRef.current = pastRef.current.slice(0, pastRef.current.length - 1);
    futureRef.current = [
      {
        nodes: JSON.parse(JSON.stringify(currentNodes)),
        edges: JSON.parse(JSON.stringify(currentEdges)),
      },
      ...futureRef.current,
    ];
    forceUpdate((n) => n + 1);
    return previous;
  }, [onChange]);

  const redo = useCallback((currentNodes: Node<any>[], currentEdges: Edge[]) => {
    if (futureRef.current.length === 0) return null;
    onChange?.();

    const next = futureRef.current[0];
    futureRef.current = futureRef.current.slice(1);
    pastRef.current = [
      ...pastRef.current,
      {
        nodes: JSON.parse(JSON.stringify(currentNodes)),
        edges: JSON.parse(JSON.stringify(currentEdges)),
      },
    ];
    forceUpdate((n) => n + 1);
    return next;
  }, [onChange]);

  const clearHistory = useCallback(() => {
    onChange?.();
    pastRef.current = [];
    futureRef.current = [];
    forceUpdate((n) => n + 1);
  }, [onChange]);

  return {
    undo,
    redo,
    takeSnapshot,
    clearHistory,
    canUndo: pastRef.current.length > 0,
    canRedo: futureRef.current.length > 0,
  };
}
