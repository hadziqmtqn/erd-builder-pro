import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Edge, Node } from '@xyflow/react';
import type { Entity } from '@/types';
import { createActiveColumns } from '@/contexts/ERDPanelContext';
import { useEditorActive } from '@/contexts/FileSessionContext';
import { useWorkspace } from '@/providers/WorkspaceContext';
import { useJumpToTableShortcut } from '@/hooks/useJumpToTableShortcut';
import type { RefusedName } from '@/hooks/useEditingEntity';
import { columnIdFromHandle } from '@/lib/erd-relationship-list';

export type PanelTarget = { type: 'table' | 'relationship'; id: string };
export type ListTab = 'tables' | 'relationships';

/** What a click on table `id` does to the panel, which has `editingId` open (null when it shows the list). */
export function tableClickAction(editingId: string | null, id: string, onNodragElement: boolean): 'none' | 'open' | 'move' {
  if (editingId === id) return 'none';
  if (editingId) return 'move';
  return onNodragElement ? 'none' : 'open';
}

interface ERDPanelsParams {
  nodes: Node<Entity>[];
  edges: Edge[];
  canEdit: boolean;
  isActive: boolean;
  shortcutEnabled: boolean;
  /** A diff review blocks editing; these panels would edit the canvas under it (BUG-042). */
  diffPending: boolean;
  /** Whether the list is open when the file opens. */
  startsOpen: boolean;
  isPhone: boolean;
  /** Called after something that covers the panel has to make room for it, such as the AI Assistant. */
  onEdit?: () => void;
}

/**
 * What the panel of one ERD shows (ERD-014.3): the list of its tables and relationships, or the editor of one of them.
 * The editor lies over the list: leaving it brings the list back if that was open. Kept out of ERDView so that component
 * stays the canvas; ERDView forwards its node, edge and pane clicks here and renders what this returns.
 */
export function useERDPanels({ nodes, edges, canEdit, isActive, shortcutEnabled, diffPending, startsOpen, isPhone, onEdit }: ERDPanelsParams) {
  const editorActive = useEditorActive();
  const { setSelectedNodeId } = useWorkspace();
  const panelRef = useRef<HTMLElement>(null);
  const [listOpen, setListOpen] = useState(startsOpen);
  const [tab, setTab] = useState<ListTab>('tables');
  const [search, setSearch] = useState('');
  /** What the list points at on the canvas, without an editor. */
  const [pointed, setPointed] = useState<PanelTarget | null>(null);
  const [selection, setSelection] = useState<PanelTarget | null>(null);
  const [openColumnId, setOpenColumnId] = useState<string | null>(null);
  const [refusedName, setRefusedName] = useState<RefusedName | null>(null);
  const [dbmlOpen, setDbmlOpen] = useState(false);
  const latest = useRef({ canEdit, diffPending, isPhone, selection, onEdit });
  latest.current = { canEdit, diffPending, isPhone, selection, onEdit };

  /** Every change of the content goes through here. The editor that leaves saves what was typed in it (BUG-188). */
  const show = useCallback((target: PanelTarget | null, { refused = null, pointed = null }: { refused?: RefusedName | null; pointed?: PanelTarget | null } = {}) => {
    setSelection(target);
    setRefusedName(refused);
    setPointed(pointed);
    setOpenColumnId(null);
    // The AI Assistant gets the table that is active here.
    const active = target ?? pointed;
    setSelectedNodeId(active?.type === 'table' ? active.id : null);
    if (!target) return;
    setListOpen(true);
    setDbmlOpen(false);
  }, [setSelectedNodeId]);

  const openList = useCallback((nextTab?: ListTab) => {
    if (latest.current.diffPending) return;
    show(null);
    setListOpen(true);
    setDbmlOpen(false);
    if (nextTab) setTab(nextTab);
  }, [show]);
  const closePanel = useCallback(() => { show(null); setListOpen(false); }, [show]);
  /** Nothing is active anymore; the list stays open if it was. */
  const deselect = useCallback(() => latest.current.isPhone ? closePanel() : show(null), [closePanel, show]);

  const findTable = useCallback(() => {
    openList('tables');
    requestAnimationFrame(() => panelRef.current?.querySelector<HTMLInputElement>('[data-list-search]')?.focus());
  }, [openList]);
  const listShortcut = useJumpToTableShortcut(isActive && shortcutEnabled, findTable);

  /** Opens the editor of a table. False when this file cannot be changed now. */
  const openTable = useCallback((id: string, refused: RefusedName | null = null) => {
    if (!latest.current.canEdit || latest.current.diffPending) return false;
    show({ type: 'table', id }, { refused });
    setTab('tables');
    return true;
  }, [show]);
  /** The same for an explicit wish to edit, which brings the panel in front of whatever covers it. */
  const editTable = useCallback((id: string) => {
    if (openTable(id)) latest.current.onEdit?.();
  }, [openTable]);
  const editAgain = useCallback((refused: RefusedName) => {
    if (openTable(refused.tableId, refused)) latest.current.onEdit?.();
  }, [openTable]);
  const pointAt = useCallback((id: string) => show(null, { pointed: { type: 'table', id } }), [show]);
  /** Opens the editor of a relationship. In a file that cannot be changed it only points at the two tables. */
  const openRelationship = useCallback((id: string) => {
    if (latest.current.diffPending) return;
    const target: PanelTarget = { type: 'relationship', id };
    if (latest.current.canEdit) show(target);
    else show(null, { pointed: target });
    setTab('relationships');
  }, [show]);

  // Stable for EntityNode, so opening the editor from a table does not re-render every table node.
  const editTableRef = useRef(editTable);
  editTableRef.current = editTable;
  const openTableEditor = useCallback((id: string) => editTableRef.current(id), []);

  const toggleDBML = useCallback(() => {
    if (latest.current.diffPending) return;
    show(null);
    setDbmlOpen(open => !open);
  }, [show]);
  const closeDBML = useCallback(() => setDbmlOpen(false), []);

  // A click on a table opens its editor (ERD-007.3, owner's call A: one click instead of an unexplained double-click);
  // with an editor open, it moves to that table. Clicks on a connection point or a menu button (`.nodrag`) only select.
  // A file that cannot be changed only points at the table.
  const onNodeClick = useCallback((id: string, target?: EventTarget) => {
    const onNodrag = target instanceof Element && Boolean(target.closest('.nodrag'));
    const { selection: current, canEdit: editable, diffPending: reviewing } = latest.current;
    if (reviewing) return;
    if (!editable) { if (!onNodrag) pointAt(id); return; }
    const editingId = current?.type === 'table' ? current.id : null;
    if (tableClickAction(editingId, id, onNodrag) !== 'none') openTable(id);
  }, [openTable, pointAt]);
  const onNodeDoubleClick = useCallback((id: string, target: EventTarget) => {
    const current = latest.current.selection;
    if (current?.type === 'table' && current.id === id) return;
    if (!(target instanceof Element && target.closest('.nodrag'))) openTable(id);
  }, [openTable]);

  useEffect(() => {
    if (!diffPending) return;
    show(null);
    setDbmlOpen(false);
  }, [diffPending, show]);

  // Esc leaves the editor; inside a field it only leaves the field.
  useEffect(() => {
    if (!selection) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !editorActive()) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]')) return;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable || target.closest('.cm-editor'))) {
        target.blur();
        return;
      }
      deselect();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selection, editorActive, deselect]);

  // What is being edited was deleted, or editing is no longer allowed.
  useEffect(() => {
    const items: { id: string }[] = selection?.type === 'table' ? nodes : edges;
    if (selection && (!canEdit || !items.some(item => item.id === selection.id))) deselect();
    if (!canEdit) setDbmlOpen(false);
  }, [selection, nodes, edges, canEdit, deselect]);

  const active = selection ?? pointed;
  const edgeInFocus = active?.type === 'relationship' ? edges.find(edge => edge.id === active.id) ?? null : null;
  const selectedEdge = selection ? edgeInFocus : null;
  const selectedNode = selection?.type === 'table' ? nodes.find(node => node.id === selection.id) : undefined;
  const selectedTable = useMemo(() => selectedNode
    ? selectedNode.data.id === selectedNode.id ? selectedNode.data : { ...selectedNode.data, id: selectedNode.id }
    : null, [selectedNode?.data, selectedNode?.id]);

  // What the panel points at: those tables get a ring and their relationship lines are emphasised. Every other table
  // stays solid (owner's call, 8 November 2026: no dimming).
  const tableInFocus = active?.type === 'table' ? active.id : null;
  const focus = useMemo(() => {
    if (edgeInFocus) return { tables: new Set([edgeInFocus.source, edgeInFocus.target]), edges: new Set([edgeInFocus.id]) };
    if (!tableInFocus || !nodes.some(node => node.id === tableInFocus)) return null;
    return { tables: new Set([tableInFocus]), edges: new Set(edges.filter(edge => edge.source === tableInFocus || edge.target === tableInFocus).map(edge => edge.id)) };
  }, [edgeInFocus, tableInFocus, nodes, edges]);

  const [activeColumns] = useState(createActiveColumns);
  const edgeKey = edgeInFocus && JSON.stringify([edgeInFocus.source, edgeInFocus.sourceHandle, edgeInFocus.target, edgeInFocus.targetHandle]);
  useEffect(() => {
    if (edgeInFocus) activeColumns.set([
      { tableId: edgeInFocus.source, columnId: columnIdFromHandle(edgeInFocus.sourceHandle) ?? '' },
      { tableId: edgeInFocus.target, columnId: columnIdFromHandle(edgeInFocus.targetHandle) ?? '' },
    ]);
    else activeColumns.set(tableInFocus && openColumnId ? [{ tableId: tableInFocus, columnId: openColumnId }] : []);
  }, [activeColumns, edgeKey, tableInFocus, openColumnId]);

  const isOpen = !diffPending && (listOpen || selection !== null);
  return {
    panelRef, isOpen, selection, selectedTable, selectedEdge, tab, setTab, search, setSearch, pointedId: pointed?.id ?? null, pointAt,
    openList, closePanel, deselect, listShortcut, editTable, openTableEditor, openTable, openRelationship,
    refusedName, editAgain, setOpenColumnId, activeColumns, dbmlOpen, toggleDBML, closeDBML, focus, onNodeClick, onNodeDoubleClick,
  };
}
