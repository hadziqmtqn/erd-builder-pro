import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Edge } from '@xyflow/react';
import { useEditorActive } from '@/contexts/FileSessionContext';
import type { FlowchartSymbol } from '@/lib/flowchart-links';

export type FlowchartTarget = { type: 'symbol' | 'connector'; id: string };
export type FlowchartTab = 'symbols' | 'connectors';

interface FlowchartPanelsParams {
  nodes: FlowchartSymbol[];
  edges: Edge[];
  /** Whether the list is open when the file opens. */
  startsOpen: boolean;
  isPhone: boolean;
  /** An editor opens, which needs the place of the drawer on the right. */
  onEdit?: () => void;
}

/**
 * What the panel of one flowchart shows (ERD-014.8): the list of its symbols and connectors, or one of them. Like the
 * panel of an ERD, it has an editor that lies over the list. In a file that cannot be changed it shows the same item to read.
 */
export function useFlowchartPanels({ nodes, edges, startsOpen, isPhone, onEdit }: FlowchartPanelsParams) {
  const editorActive = useEditorActive();
  const panelRef = useRef<HTMLElement>(null);
  const onEditRef = useRef(onEdit);
  onEditRef.current = onEdit;
  const [listOpen, setListOpen] = useState(startsOpen);
  const [tab, setTab] = useState<FlowchartTab>('symbols');
  const [search, setSearch] = useState('');
  const [selection, setSelection] = useState<FlowchartTarget | null>(null);
  /** The symbol that the list points at on the canvas, without an editor. */
  const [pointedId, setPointedId] = useState<string | null>(null);
  /** The symbol that was just added: its text is selected, so typing names it. */
  const [addedId, setAddedId] = useState<string | null>(null);

  /** Every change of the content goes through here. The editor that leaves saves what was typed in it. */
  const show = useCallback((target: FlowchartTarget | null, pointed: string | null = null) => {
    setSelection(target);
    setPointedId(pointed);
    setAddedId(null);
    if (!target) return;
    onEditRef.current?.();
    setListOpen(true);
    setTab(target.type === 'symbol' ? 'symbols' : 'connectors');
  }, []);
  const openSymbol = useCallback((id: string) => show({ type: 'symbol', id }), [show]);
  const openConnector = useCallback((id: string) => show({ type: 'connector', id }), [show]);
  const openAdded = useCallback((id: string) => { openSymbol(id); setAddedId(id); }, [openSymbol]);
  const pointAt = useCallback((id: string) => show(null, id), [show]);
  const openList = useCallback((nextTab?: FlowchartTab) => {
    show(null);
    setListOpen(true);
    if (nextTab) setTab(nextTab);
  }, [show]);
  const closePanel = useCallback(() => { show(null); setListOpen(false); }, [show]);
  /** Nothing is active anymore; the list stays open if it was. */
  const deselect = useCallback(() => isPhone ? closePanel() : show(null), [isPhone, closePanel, show]);

  // Esc leaves the editor; inside a field it only leaves the field.
  useEffect(() => {
    if (!selection) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !editorActive()) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]')) return;
      if (target?.matches('input, textarea, [contenteditable="true"]')) { target.blur(); return; }
      deselect();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selection, editorActive, deselect]);

  const symbol = selection?.type === 'symbol' ? nodes.find(({ id }) => id === selection.id) ?? null : null;
  const connector = selection?.type === 'connector' ? edges.find(({ id }) => id === selection.id) ?? null : null;
  // What is shown was deleted, here or by someone else.
  const isGone = selection !== null && !symbol && !connector;
  useEffect(() => { if (isGone) deselect(); }, [isGone, deselect]);

  // What the panel is about gets a ring, and its connectors are emphasised.
  const symbolInFocus = symbol?.id ?? pointedId;
  const { source, target } = connector ?? {};
  const connectorId = connector?.id;
  const focus = useMemo(() => {
    if (connectorId) return { symbols: new Set([source!, target!]), connectors: new Set([connectorId]) };
    if (!symbolInFocus) return null;
    return { symbols: new Set([symbolInFocus]), connectors: new Set(edges.filter(edge => edge.source === symbolInFocus || edge.target === symbolInFocus).map(({ id }) => id)) };
  }, [connectorId, source, target, symbolInFocus, edges]);

  return {
    panelRef, isOpen: listOpen || selection !== null, symbol, connector, tab, setTab, search, setSearch, pointedId, addedId, focus,
    openSymbol, openConnector, openAdded, pointAt, openList, closePanel, deselect,
  };
}
export type FlowchartPanels = ReturnType<typeof useFlowchartPanels>;
