import React, { useCallback, useState } from 'react';
import { 
  ReactFlow, 
  Background, 
  BackgroundVariant,
  OnConnect,
  OnNodesChange,
  OnEdgesChange,
  Node,
  Edge,
  MarkerType,
  Position,
  ConnectionLineType,
  useReactFlow,
  reconnectEdge,
  EdgeLabelRenderer,
  type EdgeProps,
  type Connection,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { MessageCircle } from 'lucide-react';

import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu";
import EntityNode from '../diagram/EntityNode';
import { CommentMarker, ERDCommentsProvider, OPEN_COMMENT_EVENT, PrepareCommentAnchor, type CommentAnchor, type ERDCommentsConfig } from '../diagram/ERDComments';
import { SchemaDiffOverlay } from '../diagram/SchemaDiffOverlay';
import { viewportBesidePanels } from '@/lib/canvas-panel-focus';
import { Entity } from '@/types';
import { useAIAction } from '@/contexts/AIActionContext';
import { applyToErdContent, ErdApplyResult } from '@/components/ai/actions/erdActions';
import { toast } from 'sonner';
import { computeSchemaDiff, DiffResult } from '@/lib/schema-diff';
import { mergeSchemaChanges } from '@/lib/schema-merge';
import { useWorkspace } from '@/providers/WorkspaceContext';
import { prepareCanvasAnchor } from '@/lib/fileComments';
import { EyeOff, Monitor } from 'lucide-react';
import { buildErdIndexes, erdColumnKey, erdSourceColumnKey } from '@/lib/erd-indexes';
import { canvasLayout, dbSchemaToCanvas, keepsDbRelation } from '@/lib/db-client-schema';
import { useDatabaseSchemaSync } from '@/hooks/useDatabaseSchemaSync';
import { setSchemaCache } from '@/hooks/useDataViewerHelpers';
import { focusErdEdge, styleErdEdges } from '@/lib/erd-edge-style';
import { ERD_HISTORY_PREVIEW_EVENT, type ErdHistoryPreview } from '@/lib/history-diagram';
import { ERD_REPOSITORY_APPLIED_EVENT, ERD_REPOSITORY_PREVIEW_EVENT, type RepositoryPreview } from '@/lib/repository-preview';
import { syncDBMLWithCanvas } from '@/lib/dbml-canvas-sync';
import { isDbmlCoreLoaded, loadDbmlCore, preloadDbmlCore } from '@/lib/dbml-core';
import { constrainDbClientChanges, constrainTableChanges, tableSize } from '@/lib/erd-geometry';
import { ERDRoutedEdge, ERDRoutingContext } from '@/components/diagram/ERDRoutedEdge';
import { ERDEdgeLabels } from '@/components/diagram/ERDEdgeLabels';
import { useSettledERDCanvasSnapshot } from '@/contexts/ERDCanvasContext';
import { sameCanvasItems } from '@/lib/erd-canvas-equality';
import { canRelateTypes } from '@/lib/relation-types';

const connectionLineStyle = { stroke: 'var(--info)', strokeWidth: 2, strokeDasharray: 5 };
const nodeTypes = {
  entity: EntityNode,
};

function CommentableEdge(props: EdgeProps) {
  const offset = 16;
  const x = props.sourceX + (props.sourcePosition === Position.Right ? offset : props.sourcePosition === Position.Left ? -offset : 0);
  const y = props.sourceY + (props.sourcePosition === Position.Bottom ? offset : props.sourcePosition === Position.Top ? -offset : 0);
  return <>
    <ERDRoutedEdge {...props} />
    <EdgeLabelRenderer>
      <div className="nodrag nopan pointer-events-auto absolute" style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}>
        <CommentMarker anchor={{ type: 'relationship', id: props.id }} />
      </div>
    </EdgeLabelRenderer>
  </>;
}

const edgeTypes = { commentable: CommentableEdge, smoothstep: ERDRoutedEdge };

interface ERDViewProps {
  nodes: Node<Entity>[];
  edges: Edge[];
  setNodes: React.Dispatch<React.SetStateAction<Node<Entity>[]>>;
  setEdges: React.Dispatch<React.SetStateAction<Edge[]>>;
  onNodesChange: OnNodesChange<Node<Entity>>;
  onEdgesChange: OnEdgesChange;
  onConnect: OnConnect;
  onNodeClick: (event: React.MouseEvent, node: Node) => void;
  onNodeDoubleClick?: (event: React.MouseEvent, node: Node) => void;
  onEdgeClick?: (event: React.MouseEvent, edge: Edge) => void;
  onPaneClick: () => void;
  onMove: (event: any, viewport: any) => void;
  addEntity: (center?: { x: number; y: number }) => string | void;
  onImportSQL?: () => void;
  onAutoLayout?: () => void;
  onDatabaseSchemaApplied?: (nodes: Node<Entity>[], edges: Edge[], schema: any) => void;
  handleExportSQL: (dialect: 'postgresql' | 'mysql') => void;
  onNodeDragStop?: () => void;

  handleExportImage: () => void;
  isReadOnly?: boolean;
  isDbClient?: boolean;
  isActive?: boolean;
  sourceConnectionId?: number;

  undo?: () => void;
  redo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  takeSnapshot?: (nodes: Node<Entity>[], edges: Edge[]) => void;
  isLoading?: boolean;
  selectedNodeId?: string | null;
  onMoveEnd?: (e: any, v: any) => void;
  lastView?: LastView;
  saveDiagram?: (nodes: Node<Entity>[], edges: Edge[], viewport: any, options?: { dbmlSource?: string }) => Promise<void | boolean>;
  triggerDebouncedSync?: () => void;
  pendingErdDiffTrigger?: number;
  // Exposed helpers from useERDSession for onReconnect validation
  extractColumnIdFromHandle?: (handle?: string | null) => string | null;
  getRelationKey?: (edge: Edge) => string | null;
  dedupeEdgesByRelation?: (edges: Edge[]) => Edge[];
  onEdgeReconnect?: (edges: Edge[]) => void;
  comments?: ERDCommentsConfig;
}


import { ERDToolbar } from '@/components/diagram/ERDToolbar';
import { LinkTablesBar } from '@/components/diagram/LinkTablesBar';
import { useLinkTables } from '@/hooks/useLinkTables';
import { sendWaitingEdit } from '@/hooks/useWaitingTableEdit';
import { useIsTouch } from '@/hooks/useIsTouch';
import { useEditorActive } from '@/contexts/FileSessionContext';
import { ActiveColumnsContext, ERDTableActionsContext } from '@/contexts/ERDPanelContext';
import { useFilePanes } from '@/contexts/FilePanesContext';
import { ERDPanelContent } from '@/components/diagram/ERDPanelContent';
import { ERDOpenPanel } from '@/components/diagram/ERDOpenPanel';
import { ERDDBMLDrawer } from '@/components/diagram/ERDDBMLDrawer';
import { ERDEmptyHint } from '@/components/diagram/ERDEmptyHint';
import { useIsMobile } from '@/hooks/use-mobile';
import { afterResize, useERDCanvasFocus } from '@/hooks/useERDCanvasFocus';
import { useERDFit, type LastView } from '@/hooks/useERDFit';
import { useERDPanelPlace } from '@/hooks/useERDPanelPlace';
import { useERDPanels } from '@/hooks/useERDPanels';
import { useGoToTable } from '@/lib/go-to-table';
import { OpeningFile } from '@/components/OpeningFile';
import { ALWAYS_RENDERED_NODES } from '@/lib/canvas-limits';
import { FileCanvas } from '@/components/FileCanvas';
import { useCutNameTip } from '@/components/ui/cut-name';
import { cn } from '@/lib/utils';

/** Focuses and selects the name field of a table or a relationship once its editor has rendered (a few frames at most). */
function focusName(field: 'table-name-input' | 'link-column', id: string, frames = 30) {
  const input = document.querySelector<HTMLInputElement>(`[data-${field}="${CSS.escape(id)}"]`);
  if (input) { input.focus({ preventScroll: true }); input.select(); return; }
  if (frames > 0) requestAnimationFrame(() => focusName(field, id, frames - 1));
}

const ERDViewComponent = ({
  nodes,
  edges,
  setNodes,
  setEdges,
  onNodesChange,
  onEdgesChange,
  onConnect,
  onNodeClick,
  onNodeDoubleClick,
  onEdgeClick,
  onPaneClick,
  onMove,
  addEntity,
  onImportSQL,
  onAutoLayout,
  onDatabaseSchemaApplied,
  handleExportImage,
  isReadOnly = false,
  isDbClient = false,
  isActive = true,
  sourceConnectionId,

  undo,
  redo,
  canUndo,
  canRedo,
  takeSnapshot,
  selectedNodeId,
  onNodeDragStop,
  onMoveEnd,
  lastView,
  isLoading,
  saveDiagram,
  triggerDebouncedSync,
  pendingErdDiffTrigger,
  extractColumnIdFromHandle,
  getRelationKey,
  dedupeEdgesByRelation,
  onEdgeReconnect,
  comments,
}: ERDViewProps) => {

  const { registerContentHandler, setSelectionText, setActionContextData, setRightPanelMode } = useAIAction();
  const editorActive = useEditorActive();
  const { getViewport, getNodes, getEdges, setViewport, setCenter } = useReactFlow();
  const { resolvedTheme, activeDiagram, flushPendingSaves, syncDrafts, hasPendingSyncs, isLocalSaving,
    handleEntityUpdate, handleRelationshipUpdate, handleEdgeUpdate, handleEdgeFlip, deleteEdge, duplicateEntity, waitingTableEditRef } = useWorkspace();
  const isProductionDb = isDbClient;

  // The server rejects a comment anchor it has not saved yet (a table or relationship added moments ago),
  // so before a new thread starts, save and push the canvas while an edit is still pending (BUG-078).
  const prepareAnchor = (anchor: CommentAnchor) => prepareCanvasAnchor(anchor, {
    items: (anchor.type === 'table' ? getNodes() : getEdges()) as Array<{ id: string }>,
    editable: !isReadOnly && !isProductionDb && Boolean(saveDiagram),
    pending: isLocalSaving || hasPendingSyncs,
    push: async () => {
      // Not saveDiagram: the auto-save would then save the same edit again (BUG-181).
      await flushPendingSaves();
      await syncDrafts();
    },
  });

  const [isReconnecting, setIsReconnecting] = useState(false);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const handleEdgeMouseEnterLocal = useCallback((_: React.MouseEvent, edge: Edge) => setHoveredEdgeId(edge.id), []);
  const handleEdgeMouseLeaveLocal = useCallback(() => setHoveredEdgeId(null), []);
  const [edgeContextMenu, setEdgeContextMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const edgeContextMenuAnchor = React.useMemo(() => edgeContextMenu ? {
    getBoundingClientRect: () => new DOMRect(edgeContextMenu.x, edgeContextMenu.y, 0, 0),
  } : null, [edgeContextMenu]);
  const canvasRef = React.useRef<HTMLDivElement>(null);
  const names = useCutNameTip();

  // The state of the panel and the DBML drawer lives in useERDPanels (called below).
  const canEdit = !isReadOnly && !isProductionDb;
  const lowDetailRef = React.useRef(false);

  const handleEdgeContextMenuLocal = useCallback((event: React.MouseEvent, edge: Edge) => {
    if (!comments) return;
    event.preventDefault();
    setEdgeContextMenu({ x: event.clientX, y: event.clientY, id: edge.id });
  }, [comments]);

  const handleEdgeComment = useCallback(() => {
    if (!edgeContextMenu) return;
    window.dispatchEvent(new CustomEvent(OPEN_COMMENT_EVENT, { detail: { type: 'relationship', id: edgeContextMenu.id } }));
    setEdgeContextMenu(null);
  }, [edgeContextMenu]);

  const userMovedRef = React.useRef(() => {});
  const handleMoveLocal = useCallback((event: any, viewport: any) => {
    if (event) userMovedRef.current();
    const lowDetail = viewport.zoom < 0.35;
    if (lowDetail !== lowDetailRef.current) {
      lowDetailRef.current = lowDetail;
      canvasRef.current?.classList.toggle('erd-canvas-low-detail', lowDetail);
    }
    onMove(event, viewport);
  }, [onMove]);

  // BUG-076: the Comments panel floats over the canvas, so the anchor is centred in the part it leaves visible.
  const focusBesidePanels = useCallback((x: number, y: number) => {
    userMovedRef.current();
    const zoom = getViewport().zoom;
    if (canvasRef.current) void setViewport(viewportBesidePanels(canvasRef.current, { x, y }, zoom), { duration: 0 });
    else void setCenter(x, y, { zoom, duration: 0 });
  }, [getViewport, setCenter, setViewport]);

  const handleDiscussionAnchorSelected = useCallback((type: "general" | "table" | "relationship", id: string | null) => {
    if (!id || type === "general") return;
    const currentNodes = getNodes() as Node<Entity>[];
    const centerOf = (node: Node<Entity>) => ({
      x: node.position.x + (node.measured?.width ?? node.width ?? 180) / 2,
      y: node.position.y + (node.measured?.height ?? node.height ?? 120) / 2,
    });
    if (type === "table") {
      const node = currentNodes.find((item) => item.id === id);
      if (node) {
        const center = centerOf(node);
        focusBesidePanels(center.x, center.y);
      }
      return;
    }
    const edge = (getEdges() as Edge[]).find((item) => item.id === id);
    if (!edge) return;
    const source = currentNodes.find((node) => node.id === edge.source);
    const target = currentNodes.find((node) => node.id === edge.target);
    if (!source || !target) return;
    const from = centerOf(source);
    const to = centerOf(target);
    focusBesidePanels((from.x + to.x) / 2, (from.y + to.y) / 2);
  }, [focusBesidePanels, getEdges, getNodes]);

  React.useEffect(() => {
    const onDiscussionAnchorSelected = (event: Event) => {
      const detail = (event as CustomEvent<{ fileId?: string; type?: "general" | "table" | "relationship"; id?: string | null }>).detail;
      if (detail?.fileId ? String(activeDiagram?.uid ?? activeDiagram?.id) !== detail.fileId : !editorActive()) return;
      if (!detail?.type) return;
      handleDiscussionAnchorSelected(detail.type, detail.id ?? null);
    };
    window.addEventListener('erd-discussion-anchor-selected', onDiscussionAnchorSelected);
    return () => window.removeEventListener('erd-discussion-anchor-selected', onDiscussionAnchorSelected);
  }, [handleDiscussionAnchorSelected, activeDiagram?.uid, activeDiagram?.id]);

  const saveCanvasAfterNodeDrag = useCallback(() => {
    if (!saveDiagram) return;
    // While tables are linked, React Flow also has the column that is not there yet.
    const currentNodes = previewTableIdRef.current ? nodesRef.current : getNodes() as Node<Entity>[];
    if (currentNodes.length === 0) return;

    // Not getEdges(): those are the styled copies that are drawn, and the auto-save would save the same drag again (BUG-181).
    void saveDiagram(currentNodes, edgesRef.current, getViewport())
      .then(() => triggerDebouncedSync?.())
      .catch(error => console.error('Error saving ERD after node drag:', error));
  }, [getNodes, getViewport, saveDiagram, triggerDebouncedSync]);

  const handleNodeDragStopLocal = useCallback(() => {
    onNodeDragStop?.();
    if (!saveDiagram) return;

    // React Flow applies the final position before the next paint. Saving on
    // that frame keeps the node positions and viewport from different renders.
    requestAnimationFrame(saveCanvasAfterNodeDrag);
  }, [onNodeDragStop, saveCanvasAfterNodeDrag, saveDiagram]);


  // ─── Multi-table selection ───────────────────────────
  const [multiSelectedIds, setMultiSelectedIds] = useState<string[]>([]);

  // ─── Visual Schema Diffing States ────────────────────
  const [pendingDiff, setPendingDiff] = useState<{
    originalNodes: Node<Entity>[];
    originalEdges: Edge[];
    proposedNodes: Node<Entity>[];
    proposedEdges: Edge[];
    diffNodes: Node<Entity>[];
    diffEdges: Edge[];
    diffResult: DiffResult;
    source: 'proposal' | 'history' | 'repository' | 'repository-compare' | 'database';
    version?: number;
    sourceLabel?: string;
    commit?: string;
    dbmlSource?: string;
  } | null>(null);
  const [approvedChangeIds, setApprovedChangeIds] = useState<string[]>([]);
  const [showChecklist, setShowChecklist] = useState(false);

  // ─── The panel, and the view of the canvas beside it (ERD-014.3) ───
  const isPhone = useIsMobile();
  const panes = useFilePanes();
  const isSplit = Boolean(panes?.desktop && panes.files.length === 2);
  const panels = useERDPanels({
    nodes, edges, canEdit, isActive, shortcutEnabled: !isProductionDb, diffPending: pendingDiff !== null,
    startsOpen: !isSplit && !isPhone, isPhone, onEdit: () => setRightPanelMode('closed'),
  });
  const { isOpen: isPanelOpen, selection, deselect, pointAt, openRelationship, editTable, openTable, openTableEditor, setOpenColumnId, onNodeClick: panelsNodeClick, onNodeDoubleClick: panelsNodeDoubleClick } = panels;
  const place = useERDPanelPlace({ isOpen: isPanelOpen, isPhone, isSplit });
  const [area, setArea] = useState<HTMLElement | null>(null);
  const { setArea: setPlaceArea } = place;
  const areaRef = useCallback((element: HTMLElement | null) => { setArea(element); setPlaceArea(element); }, [setPlaceArea]);
  const camera = useERDCanvasFocus(canvasRef);
  const view = useERDFit({ canvasRef, area, camera, nodes, isReady: !isLoading && place.isMeasured, isPhone, lastView, onMoveEnd });
  userMovedRef.current = view.userMoved;
  /** The height of the canvas that the sheet of a phone covers. */
  const coveredHeight = () => panels.panelRef.current?.dataset.side === 'sheet' ? panels.panelRef.current.offsetHeight : 0;

  // What was chosen stays in sight when the panel opens over it or takes a part of the canvas.
  const { reveal, goTo } = camera;
  const { refit, userMoved } = view;
  const selectedIds = panels.selectedEdge ? [panels.selectedEdge.source, panels.selectedEdge.target] : selection?.type === 'table' ? [selection.id] : [];
  const selectedIdsRef = React.useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const selectedKey = selectedIds.join(' ');
  React.useEffect(() => {
    if (!selectedKey) return;
    // A phone shows one table at a time: the one that was chosen stays when its sheet closes.
    if (isPhone) userMoved();
    afterResize(() => reveal(selectedIdsRef.current, coveredHeight()));
  }, [selectedKey, place.side, reveal, isPhone, userMoved]);
  // The canvas gets the height of a panel below it back. A sheet only covers the canvas.
  React.useEffect(() => { if (!isPanelOpen && !isPhone) afterResize(refit); }, [isPanelOpen, isPhone, refit]);

  const showTableOnCanvas = (id: string) => {
    pointAt(id);
    userMoved();
    afterResize(() => goTo(id, coveredHeight()));
  };
  // Search goes to a table as a click on it does: its editor opens, or the canvas shows it when nothing can be edited now.
  useGoToTable(activeDiagram && !isProductionDb ? `erd:${activeDiagram.uid ?? activeDiagram.id}` : null, id => {
    if (!canEdit || pendingDiff) { showTableOnCanvas(id); return; }
    editTable(id);
    // The table can be open already, somewhere outside the canvas.
    userMoved();
    afterResize(() => reveal([id], coveredHeight()));
  });
  const viewRelationship = (id: string) => {
    const edge = edgesRef.current.find(item => item.id === id);
    if (!edge) return;
    onEdgeClick?.({} as React.MouseEvent, edge);
    openRelationship(id);
    reveal([edge.source, edge.target], coveredHeight());
  };
  const copyRef = React.useRef(duplicateEntity);
  copyRef.current = duplicateEntity;
  const duplicateTable = async (id: string) => {
    // The copy has to have what was just changed or typed too.
    await waitingTableEditRef.current?.();
    requestAnimationFrame(() => {
      const copy = copyRef.current(id);
      if (copy) requestAnimationFrame(() => openTable(copy));
    });
  };
  const duplicateTableRef = React.useRef(duplicateTable);
  duplicateTableRef.current = duplicateTable;

  // ─── Link tables (ERD-014.18) ────────────────────────
  const isTouch = useIsTouch();
  const link = useLinkTables({
    nodes, edges, canLink: canEdit && !pendingDiff && !isLoading, fileId: String(activeDiagram?.uid ?? activeDiagram?.id ?? ''),
    onChange: next => {
      takeSnapshotRef.current?.(nodesRef.current, edgesRef.current);
      setNodes(next.nodes);
      setEdges(next.edges);
    },
    onLinked: (edgeId, hasNewName) => {
      openRelationship(edgeId);
      // A keyboard over the canvas of a touch screen would hide the result.
      if (hasNewName && !isTouch && !isPhone) requestAnimationFrame(() => focusName('link-column', edgeId));
    },
  });
  const { isOn: isLinking, takesClicks, pick: pickTable, cancel: cancelLink } = link;
  const previewTableIdRef = React.useRef(link.previewTableId);
  previewTableIdRef.current = link.previewTableId;
  const openFileId = String(activeDiagram?.uid ?? activeDiagram?.id ?? '');
  /** The file that is on screen here; null once this view is gone. */
  const openFileRef = React.useRef<string | null>(openFileId);
  React.useEffect(() => {
    openFileRef.current = openFileId;
    return () => { openFileRef.current = null; };
  }, [openFileId]);
  const isStartingLinkRef = React.useRef(false);
  const toggleLinkTables = async () => {
    if (isLinking) { cancelLink(); return; }
    if (isStartingLinkRef.current) return;
    // What was just changed or typed in the panel belongs to the file before its tables are linked.
    if (waitingTableEditRef.current) {
      isStartingLinkRef.current = true;
      try {
        if (!await sendWaitingEdit(waitingTableEditRef, () => openFileRef.current === openFileId)) return;
      } finally {
        isStartingLinkRef.current = false;
      }
    }
    setMultiSelectedIds([]);
    onPaneClick();
    if (place.side === 'right') deselect();
    else panels.closePanel();
    panels.closeDBML();
    setRightPanelMode('closed');
    link.start();
  };
  // Another way to edit takes over.
  const isEditing = selection !== null || panels.dbmlOpen;
  React.useEffect(() => { if (isEditing) cancelLink(); }, [isEditing, cancelLink]);
  // The button that had the focus is gone with the bar.
  const wasLinking = React.useRef(false);
  React.useEffect(() => {
    if (wasLinking.current && !isLinking && !isEditing && document.activeElement === document.body) area?.querySelector<HTMLElement>('[data-link-tables]')?.focus({ preventScroll: true });
    wasLinking.current = isLinking;
  }, [isLinking, isEditing, area]);

  const tableActions = React.useMemo(() => ({
    edit: (id: string) => { if (!takesClicks()) openTableEditor(id); }, duplicate: (id: string) => void duplicateTableRef.current(id), isLinking,
  }), [openTableEditor, takesClicks, isLinking]);

  // A new table opens its editor with the name selected, so typing names it straight away (ERD-007.3).
  const addTable = useCallback(() => {
    const { x, y, zoom } = getViewport();
    const { width, height } = camera.canvasSize();
    const id = addEntity({ x: (width / 2 - x) / zoom, y: (height / 2 - y) / zoom });
    if (!id || !canEdit) return;
    requestAnimationFrame(() => {
      editTable(id);
      if (!isPhone) afterResize(refit);
      focusName('table-name-input', id);
    });
  }, [addEntity, camera, canEdit, editTable, getViewport, isPhone, refit]);
  const autoLayout = () => {
    onAutoLayout?.();
    afterResize(view.fitView);
  };

  const handleNodeClickLocal = useCallback((e: React.MouseEvent, n: Node) => {
    if (isLinking) { pickTable(n.id); return; }
    if (takesClicks()) return;
    if (e.ctrlKey || e.metaKey) {
      e.stopPropagation();
      setMultiSelectedIds(prev => {
        const exists = prev.includes(n.id);
        return exists ? prev.filter(id => id !== n.id) : [...prev, n.id];
      });
      return;
    }
    setMultiSelectedIds([]);
    onNodeClick(e, n);
    panelsNodeClick(n.id, e.target);
  }, [onNodeClick, panelsNodeClick, isLinking, pickTable, takesClicks]);

  // The DB Client view passes neither handler.
  const handleNodeDoubleClickLocal = useCallback((e: React.MouseEvent, n: Node) => {
    if (takesClicks()) return;
    onNodeDoubleClick?.(e, n);
    panelsNodeDoubleClick(n.id, e.target);
  }, [onNodeDoubleClick, panelsNodeDoubleClick, takesClicks]);

  const handlePaneClickLocal = useCallback(() => {
    if (isLinking) { cancelLink(); return; }
    setMultiSelectedIds([]);
    onPaneClick();
    deselect();
  }, [onPaneClick, deselect, isLinking, cancelLink]);

  const handleEdgeClickLocal = useCallback((e: React.MouseEvent, edge: Edge) => {
    if (isLinking) return;
    onEdgeClick?.(e, edge);
    openRelationship(edge.id);
  }, [onEdgeClick, openRelationship, isLinking]);

  // Collect all visually-selected node IDs (multi-select + primary)
  const allSelectedIds = React.useMemo(() => {
    if (multiSelectedIds.length > 0) return multiSelectedIds;
    if (selectedNodeId) return [selectedNodeId];
    return [];
  }, [multiSelectedIds, selectedNodeId]);

  const { focus } = panels;
  const { preview, marks } = link;
  // Styled copies kept per table, so a dim or focus class does not re-create every node on each drag frame.
  const styledCacheRef = React.useRef(new Map<string, { node: Node<Entity>; selected: boolean; className?: string; styled: Node<Entity> }>());
  const styledNodes = React.useMemo(() => {
    const cache = styledCacheRef.current;
    const next = new Map<string, { node: Node<Entity>; selected: boolean; className?: string; styled: Node<Entity> }>();
    const result = (preview?.nodes ?? nodes).map(node => {
      const selected = allSelectedIds.includes(node.id);
      const className = marks?.get(node.id) ?? (focus?.tables.has(node.id) ? 'erd-node-focus' : undefined);
      // Use !! to normalize undefined/null to boolean — avoids creating wrappers
      // for all nodes on the first drag after setNodes() (which may lack `selected`)
      if (!!node.selected === selected && node.className === className) return node;
      const hit = cache.get(node.id);
      const styled = hit && hit.node === node && hit.selected === selected && hit.className === className ? hit.styled : { ...node, selected, className };
      next.set(node.id, { node, selected, className, styled });
      return styled;
    });
    styledCacheRef.current = next;
    return result;
  }, [nodes, allSelectedIds, focus, preview, marks]);

  const diffNodesWithMode = React.useMemo(() => {
    if (!pendingDiff) return [];
    return pendingDiff.diffNodes.map(n => ({
      ...n,
      data: {
        ...n.data,
        isDiffMode: true
      }
    }));
  }, [pendingDiff]);

  const hasComments = Boolean(comments);
  const styledEdges = React.useMemo(() => styleErdEdges(edges, allSelectedIds, isLinking ? null : hoveredEdgeId).map(edge => {
    const styled = focus?.edges.has(edge.id) ? focusErdEdge(edge) : edge;
    return hasComments ? { ...styled, type: 'commentable' } : styled;
  }).concat(preview ? styleErdEdges(preview.edges.slice(-1), [], preview.edges[preview.edges.length - 1].id) : []), [preview, edges, allSelectedIds, hasComments, hoveredEdgeId, isLinking, focus]);
  const styledDiffEdges = React.useMemo(
    () => pendingDiff ? styleErdEdges(pendingDiff.diffEdges) : [],
    [pendingDiff],
  );

  // Filter out selection-only changes to avoid unnecessary re-renders from React Flow
  const handleNodesChangeLocal = useCallback(
    (changes: any[]) => {
      // A table that shows the column of Link tables is higher than the real one.
      const dataChanges = changes.filter((change: any) => change.type !== 'select' && !(change.type === 'dimensions' && change.id === previewTableIdRef.current));
      if (dataChanges.length === 0) return;
      const safeChanges = isProductionDb ? constrainDbClientChanges(dataChanges, nodesRef.current)
        : isReadOnly ? dataChanges : constrainTableChanges(dataChanges, nodesRef.current);
      onNodesChange(safeChanges);
      if (safeChanges !== dataChanges && dataChanges.some(change => change.type === 'dimensions')) {
        requestAnimationFrame(() => { onNodeDragStop?.(); saveCanvasAfterNodeDrag(); });
      }
    },
    [onNodesChange, isReadOnly, isProductionDb, onNodeDragStop, saveCanvasAfterNodeDrag],
  );

  // ─── Refs for callback stability ──────────────────────
  const nodesRef = React.useRef(nodes);
  const edgesRef = React.useRef(edges);
  const selectedNodeIdRef = React.useRef(selectedNodeId);
  const allSelectedIdsRef = React.useRef(allSelectedIds);
  nodesRef.current = nodes;
  edgesRef.current = edges;
  selectedNodeIdRef.current = selectedNodeId;
  allSelectedIdsRef.current = allSelectedIds;

  // ─── Send selected tables context to AI ──────────────
  // Only fires when selection (set of IDs) changes — NOT on position changes during drag
  React.useEffect(() => {
    if (!isActive) { setSelectionText(null); return; }
    if (allSelectedIds.length > 0) {
      const selectedNodes = allSelectedIds
        .map(id => nodesRef.current.find(n => n.id === id))
        .filter((n): n is Node<Entity> => !!n);
      if (selectedNodes.length === 0) return;

      const tableDetails = selectedNodes.map(n => {
        const name = n.data.name || n.data.label || n.id;
        const cols = (n.data.columns || []).map((c: any) => `${c.name}: ${c.type}${c.max_length ? `(${c.max_length})` : ''}${c.numeric_precision ? `(${c.numeric_precision}${c.numeric_scale !== null && c.numeric_scale !== undefined ? `,${c.numeric_scale}` : ''})` : ''}${c.is_pk ? ' PK' : ''}${c.is_nullable ? ' NULL' : ''}${c.comment ? ` -- ${c.comment}` : ''}`);
        return `${name} (${cols.join(', ')})`;
      }).join('; ');
      setSelectionText(`Tables: ${tableDetails}`);
    } else {
      setSelectionText(null);
    }
  }, [allSelectedIds, setSelectionText, isActive]);

  React.useEffect(() => {
    if (!isActive) return;
    const primaryNode = selectedNodeId ? nodesRef.current.find(n => n.id === selectedNodeId) ?? null : null;
    const multiSelected = allSelectedIds
      .map(id => nodesRef.current.find(n => n.id === id))
      .filter((n): n is Node<Entity> => !!n);
    setActionContextData({
      nodes: nodesRef.current,
      edges: edgesRef.current,
      selectedNode: primaryNode,
      multiSelectedNodes: multiSelected,
    });
  }, [selectedNodeId, allSelectedIds, setActionContextData, isActive]);
  const takeSnapshotRef = React.useRef(takeSnapshot);
  takeSnapshotRef.current = takeSnapshot;
  const handleNodeDragStartLocal = useCallback(() => {
    takeSnapshotRef.current?.(nodesRef.current, edgesRef.current);
  }, []);

  // Stable reconnect handlers: React Flow passes these to every edge, so inline functions re-rendered all edges on each drag frame.
  const handleReconnectStart = useCallback(() => { if (isProductionDb) setIsReconnecting(true); }, [isProductionDb]);
  const handleReconnectEnd = useCallback(() => setIsReconnecting(false), []);
  const handleReconnect = useCallback((oldEdge: Edge, connection: Connection) => {
    if (pendingDiff) return;
    if (!connection.sourceHandle || !connection.targetHandle) return;
    if (isProductionDb) {
      if (!keepsDbRelation(oldEdge, connection)) {
        toast.info('Only the connector position can be changed');
        return;
      }
      const nextEdges = reconnectEdge(oldEdge, connection, edgesRef.current);
      setEdges(nextEdges);
      onEdgeReconnect?.(nextEdges);
      return;
    }
    if (isReadOnly) return;
    const erdIndexes = buildErdIndexes(nodesRef.current, edgesRef.current);
    const sourceNode = erdIndexes.nodesById.get(connection.source);
    const targetNode = erdIndexes.nodesById.get(connection.target);
    if (sourceNode && targetNode) {
      const srcId = String(connection.sourceHandle).replace(/^col-/, '').replace(/-(source|target)(-(l|r))?$/, '');
      const tgtId = String(connection.targetHandle).replace(/^col-/, '').replace(/-(source|target)(-(l|r))?$/, '');
      const srcCol = erdIndexes.columnsByNodeAndId.get(erdColumnKey(sourceNode.id, srcId));
      const tgtCol = erdIndexes.columnsByNodeAndId.get(erdColumnKey(targetNode.id, tgtId));
      // An end that stays on its column links nothing new, so its type does not matter (BUG-178).
      if (srcCol && tgtCol && !keepsDbRelation(oldEdge, connection) && !canRelateTypes(srcCol.type, tgtCol.type)) {
        toast.error('Type Mismatch', { description: `Cannot reconnect ${srcCol.type} to ${tgtCol.type}` });
        return;
      }

      // ─── Duplicate relation check ────────────────────────────
      if (extractColumnIdFromHandle && getRelationKey) {
        const srcColId = extractColumnIdFromHandle(connection.sourceHandle);
        const tgtColId = extractColumnIdFromHandle(connection.targetHandle);
        if (srcColId && tgtColId) {
          const srcName = srcCol?.name?.toLowerCase();
          const tgtName = tgtCol?.name?.toLowerCase();
          const cSrcNameKey = srcName ? `${connection.source}:${srcName}` : null;
          const cTgtNameKey = tgtName ? `${connection.target}:${tgtName}` : null;

          const newKey = `${[connection.source, connection.target].sort().join(':')}:${[srcColId, tgtColId].sort().join(':')}`;
          const isDuplicateById = erdIndexes.edgesByRelationKey.get(newKey)?.some(edge => edge.id !== oldEdge.id) ?? false;
          const relationNameKey = cSrcNameKey && cTgtNameKey
            ? [cSrcNameKey, cTgtNameKey].sort().join('::')
            : null;
          const isDuplicateByName = relationNameKey
            ? erdIndexes.edgesByRelationName.get(relationNameKey)?.some(edge => edge.id !== oldEdge.id) ?? false
            : false;
          const isDuplicate = isDuplicateById || isDuplicateByName;

          if (isDuplicate) {
            toast.info('Relation already exists');
            return;
          }
        }
      }

      // ─── FK already related check ──────────────────────────
      if (extractColumnIdFromHandle && srcCol?.name) {
        const conflictingEdge = erdIndexes.edgesBySourceColumnName
          .get(erdSourceColumnKey(sourceNode.data.name, srcCol.name))
          ?.find(edge => edge.id !== oldEdge.id);
        if (conflictingEdge) {
          const targetTable = erdIndexes.nodesById.get(conflictingEdge.target);
          toast.error('FK already related', {
            description: `This column is already related to ${targetTable?.data.name || 'another table'}. One FK column can only point to one PK.`,
            duration: 4000,
          });
          return;
        }
      }
    }
    takeSnapshotRef.current?.(nodesRef.current, edgesRef.current);
    const newEds = reconnectEdge(oldEdge, connection, edgesRef.current);
    const deduped = dedupeEdgesByRelation ? dedupeEdgesByRelation(newEds) : newEds;
    setEdges(deduped);
  }, [pendingDiff, isProductionDb, isReadOnly, setEdges, onEdgeReconnect, extractColumnIdFromHandle, getRelationKey, dedupeEdgesByRelation]);

  // ─── Visual Schema Diffing Callbacks ────────────────
  const startDiff = useCallback((origNodes: Node<Entity>[], origEdges: Edge[], propNodes: Node<Entity>[], propEdges: Edge[], options: { source?: 'proposal' | 'history' | 'repository' | 'repository-compare' | 'database'; version?: number; sourceLabel?: string; commit?: string; dbmlSource?: string } = {}) => {
    const diffData = computeSchemaDiff(origNodes, origEdges, propNodes, propEdges);
    const source = options.source || 'proposal';
    if (diffData.changes.length === 0) {
      setPendingDiff(null);
      toast.success(source.startsWith('repository') ? 'Repository schema matches the comparison source' : 'No schema changes found');
      return;
    }
    setApprovedChangeIds(diffData.changes.map(change => change.id));
    setPendingDiff({
      originalNodes: origNodes,
      originalEdges: origEdges,
      proposedNodes: propNodes,
      proposedEdges: propEdges,
      diffNodes: diffData.nodes,
      diffEdges: diffData.edges,
      diffResult: diffData,
      source,
      version: options.version,
      sourceLabel: options.sourceLabel,
      commit: options.commit,
      dbmlSource: options.dbmlSource,
    });
    setShowChecklist(source !== 'proposal');
  }, []);

  React.useEffect(() => {
    const previewHistory = (event: Event) => {
      if (isProductionDb) return;
      const preview = (event as CustomEvent<ErdHistoryPreview | undefined>).detail;
      // Closing History clears its preview in every pane: focus may have moved to the other pane by then (BUG-049).
      if (!preview) {
        setPendingDiff(current => current?.source === 'history' ? null : current);
        return;
      }
      if (!editorActive()) return;
      startDiff(nodesRef.current, edgesRef.current, preview.nodes, preview.edges, { source: 'history', version: preview.version });
    };
    window.addEventListener(ERD_HISTORY_PREVIEW_EVENT, previewHistory);
    return () => window.removeEventListener(ERD_HISTORY_PREVIEW_EVENT, previewHistory);
  }, [startDiff, isProductionDb]);

  React.useEffect(() => {
    const previewRepository = (event: Event) => {
      if (isProductionDb) return;
      if (!editorActive()) return;
      const preview = (event as CustomEvent<RepositoryPreview | undefined>).detail;
      if (!preview) {
        setPendingDiff(current => current?.source.startsWith('repository') ? null : current);
        return;
      }
      startDiff(
        preview.originalNodes || nodesRef.current,
        preview.originalEdges || edgesRef.current,
        preview.proposedNodes,
        preview.proposedEdges,
        {
          source: preview.canApply ? 'repository' : 'repository-compare',
          sourceLabel: preview.sourceLabel,
          commit: preview.commit,
          dbmlSource: preview.dbmlSource,
        },
      );
    };
    window.addEventListener(ERD_REPOSITORY_PREVIEW_EVENT, previewRepository);
    return () => window.removeEventListener(ERD_REPOSITORY_PREVIEW_EVENT, previewRepository);
  }, [startDiff, isProductionDb]);
  const syncedSchemaRef = React.useRef<any>(null);
  const { sync: handleSync, isSyncing } = useDatabaseSchemaSync(isActive ? sourceConnectionId : undefined, data => {
    syncedSchemaRef.current = data;
    const canvas = dbSchemaToCanvas(data.schema, canvasLayout(nodesRef.current, getViewport(), {}, edgesRef.current));
    startDiff(nodesRef.current, edgesRef.current, canvas.nodes, canvas.edges, { source: 'database' });
  });

  const handleRejectAll = useCallback(() => {
    setPendingDiff(null);
    if (pendingDiff?.source === 'history') {
      setRightPanelMode('closed');
      toast.info('Version preview closed');
    } else if (pendingDiff?.source.startsWith('repository')) {
      toast.info('Repository preview closed');
    } else {
      toast.info(pendingDiff?.source === 'database' ? 'Database schema preview closed' : 'AI schema update rejected');
    }
  }, [pendingDiff?.source, setRightPanelMode]);

  const handleApplyMerge = useCallback(() => {
    if (!pendingDiff) return;
    if (isReadOnly && !(isProductionDb && pendingDiff.source === 'database')) return;

    const { originalNodes, originalEdges, proposedNodes, proposedEdges, diffResult } = pendingDiff;
    const { nodes: finalNodes, edges: finalEdges } = mergeSchemaChanges(
      originalNodes, originalEdges, proposedNodes, proposedEdges, diffResult, approvedChangeIds,
    );

    takeSnapshotRef.current?.(nodesRef.current, edgesRef.current);
    setNodes(finalNodes);
    setEdges(finalEdges);
    setPendingDiff(null);
    if (pendingDiff.source === 'database') {
      const synced = syncedSchemaRef.current;
      if (synced && sourceConnectionId) setSchemaCache(sourceConnectionId, synced);
      onDatabaseSchemaApplied?.(finalNodes, finalEdges, synced);
    }
    toast.success(pendingDiff.source === 'database' ? 'Database schema view updated' : pendingDiff.source === 'repository' ? 'Repository schema merged successfully' : 'AI changes merged successfully!');
    if (saveDiagram) {
      const repositoryDbml = pendingDiff.source === 'repository'
        ? approvedChangeIds.length === diffResult.changes.length && pendingDiff.dbmlSource
          ? pendingDiff.dbmlSource
          : syncDBMLWithCanvas(activeDiagram?.dbml_source ?? '', finalNodes, finalEdges)
        : undefined;
      const saveOptions = repositoryDbml
        ? { dbmlSource: repositoryDbml }
        : undefined;
      saveDiagram(finalNodes, finalEdges, getViewport(), saveOptions).then(() => {
        triggerDebouncedSync?.();
        if (pendingDiff.source === 'repository') {
          window.dispatchEvent(new CustomEvent(ERD_REPOSITORY_APPLIED_EVENT, { detail: { dbmlSource: repositoryDbml, commit: pendingDiff.commit, diagramUid: activeDiagram?.uid } }));
        }
      }).catch(err => console.error('Error saving after merge:', err));
    }
  }, [pendingDiff, approvedChangeIds, setNodes, setEdges, saveDiagram, triggerDebouncedSync, getViewport, isReadOnly, isProductionDb, onDatabaseSchemaApplied, sourceConnectionId, activeDiagram?.uid, activeDiagram?.dbml_source]);

  const defaultEdgeOptions = React.useMemo(() => ({
    type: 'smoothstep' as const,
    animated: false,
    reconnectable: !isReadOnly || isProductionDb,
    style: {
      stroke: 'var(--edge-color)',
      strokeWidth: 2,
    },
    markerEnd: {
      type: MarkerType.Arrow,
      color: 'var(--edge-color)',
      width: 10,
      height: 10,
    },
  }), [isProductionDb, isReadOnly]);

  // ─── AI Content Handler: apply AI responses back to ERD diagram ──
  React.useEffect(() => {
    if (isReadOnly || isProductionDb) return;
    const unregister = registerContentHandler((content: string, _strategy: 'replace' | 'append', actionId?: string) => {
      if (!content) return;

      let result: ErdApplyResult | null = null;

      const extra = {
        selectedNodeId: selectedNodeIdRef.current,
        selectedNodeIds: allSelectedIdsRef.current,
      };

      try {
        if (actionId) {
          result = applyToErdContent(nodesRef.current, edgesRef.current, actionId, content, extra);
        } else {
          // Manual chat: try schema content (DBML first, SQL fallback), then column mutations
          result = applyToErdContent(nodesRef.current, edgesRef.current, 'erd-generate-sql', content, extra);
          if (!result) {
            result = applyToErdContent(nodesRef.current, edgesRef.current, 'erd-edit-column', content, extra);
          }
        }
      } catch (error: any) {
        toast.error('Invalid ERD schema in AI response', {
          description: error?.message || 'Fix the DBML/SQL block and try Append again.',
        });
        return;
      }

      if (result) {
        startDiff(nodesRef.current, edgesRef.current, result.nodes, result.edges);
      } else {
        toast.error('No valid changes found in response');
      }
    }, ['append']);
    return unregister;
  }, [registerContentHandler, startDiff, isReadOnly, isProductionDb]);

  // The route draws this canvas without the DBML parser (BUG-053). Saves and DBML features of an editable diagram
  // need it soon, so load it once the diagram has loaded and the page is idle.
  React.useEffect(() => {
    if (!isReadOnly && !isProductionDb && !isLoading) preloadDbmlCore();
  }, [isReadOnly, isProductionDb, isLoading]);

  // Pending schemas need the parser too. Load it when a schema is waiting and take the schema out of storage only
  // once the parser is ready, or a parse error would lose the schema.
  const [dbmlParserLoads, setDbmlParserLoads] = React.useState(0);
  const waitForDbmlParser = React.useCallback(() => {
    if (isDbmlCoreLoaded()) return false;
    void loadDbmlCore().then(() => setDbmlParserLoads(count => count + 1), () => {});
    return true;
  }, []);

  React.useEffect(() => {
    if (isReadOnly || isProductionDb) return;
    const pendingSchema = localStorage.getItem('pending_create_erd_schema')
      || localStorage.getItem('pending_create_erd_ddl');
    if (pendingSchema) {
      if (waitForDbmlParser()) return;
      localStorage.removeItem('pending_create_erd_schema');
      localStorage.removeItem('pending_create_erd_ddl');
      const result = applyToErdContent(nodesRef.current, edgesRef.current, 'erd-generate-sql', pendingSchema);
      if (result) {
        if (nodesRef.current.length === 0) {
          takeSnapshotRef.current?.([], []);
          setNodes(result.nodes);
          setEdges(result.edges);
          if (saveDiagram) {
            saveDiagram(result.nodes, result.edges, { x: 0, y: 0, zoom: 1 }).then(() => {
              // Trigger cloud sync immediately — saveDiagram only saves to IndexedDB draft,
              // and the auto-save effect has a 2-second guard that blocks newly created diagrams.
              triggerDebouncedSync?.();
            }).catch(err => {
              console.error('Error saving generated diagram:', err);
            });
          }
          toast.success('Applied generated schema to new diagram');
        } else {
          startDiff(nodesRef.current, edgesRef.current, result.nodes, result.edges);
        }
      }
    }
  }, [setNodes, setEdges, startDiff, saveDiagram, triggerDebouncedSync, isReadOnly, isProductionDb, waitForDbmlParser, dbmlParserLoads]);

  // ─── Handle pending UPDATE schema ──
  // Unlike create, update waits for server data to load first (nodes.length > 0),
  // then shows the diff/merge UI so the user can selectively merge changes.
  // pendingErdDiffTrigger allows re-processing when already on the same page.
  React.useEffect(() => {
    if (isReadOnly || isProductionDb) return;
    const pendingUpdateSchema = localStorage.getItem('pending_update_erd_schema')
      || localStorage.getItem('pending_update_erd_ddl');
    if (!pendingUpdateSchema) return;

    // Wait for server data to load — nodes will be empty during navigation,
    // then populated once selectDiagram completes
    if (nodes.length === 0) return;
    if (waitForDbmlParser()) return;

    // Consume the pending schema
    localStorage.removeItem('pending_update_erd_schema');
    localStorage.removeItem('pending_update_erd_ddl');

    const result = applyToErdContent(nodesRef.current, edgesRef.current, 'erd-generate-sql', pendingUpdateSchema);
    if (result) {
      // Use the visual diff/merge UI to compare existing data with proposed schema
      startDiff(nodesRef.current, edgesRef.current, result.nodes, result.edges);
      toast.info('Review the schema changes and merge when ready');
    } else {
      toast.error('Could not parse the schema for diff');
    }
  }, [nodes, startDiff, pendingErdDiffTrigger, isReadOnly, isProductionDb, waitForDbmlParser, dbmlParserLoads]);

  const content = (
    <FileCanvas>
      <PrepareCommentAnchor prepare={prepareAnchor} />

      {isReadOnly && isProductionDb && (
        <div data-bottom-bar className="absolute bottom-17 inset-x-0 z-10 flex justify-center px-3 pointer-events-none pointer-coarse:bottom-19">
          <div className="flex items-center gap-2 px-4 py-2 bg-warning/10 border border-warning/30 rounded-lg pointer-events-auto text-sm text-warning shadow-card">
            <EyeOff className="h-4 w-4 shrink-0" />
            <span>Schema is read-only. Layout changes do not modify the database.</span>
          </div>
        </div>
      )}

      {!pendingDiff && !isPhone && !isPanelOpen && !isLoading && !isLinking && <ERDOpenPanel count={nodes.length} shortcut={isProductionDb ? undefined : panels.listShortcut} onOpen={() => panels.openList('tables')} />}
      {!pendingDiff && !(isPhone && isPanelOpen) && <ERDToolbar
        isReadOnly={isReadOnly} isProductionDb={isProductionDb} isPhone={isPhone}
        tableCount={nodes.length} onOpenTables={() => panels.openList('tables')}
        addEntity={addTable} isLinking={isLinking} onLinkTables={() => void toggleLinkTables()} onImportSQL={onImportSQL} onAutoLayout={onAutoLayout && autoLayout}
        isTextOpen={panels.dbmlOpen} onOpenDBML={panels.toggleDBML}
        onOpenRepository={() => setRightPanelMode('repository')}
        handleSync={handleSync} isSyncing={isSyncing}
        handleExportImage={handleExportImage} undo={undo} redo={redo} canUndo={canUndo} canRedo={canRedo}
        zoom={view}
      />}
      <LinkTablesBar link={link} />
      {isLoading && (
        <div className="absolute inset-0 z-20 flex"><OpeningFile name={activeDiagram?.name} /></div>
      )}
      {canEdit && !isLoading && !pendingDiff && nodes.length === 0 && <ERDEmptyHint onAddTable={addTable} onImportSQL={onImportSQL} onOpenDBML={panels.toggleDBML} />}
      {/* Hidden without a class: React would write `className` again and drop `erd-canvas-low-detail`. */}
      <div ref={canvasRef} {...names.props} {...link.canvasProps} data-name-tips="bottom" className="min-h-0 flex-1" style={{ opacity: isLoading || (nodes.length > 0 && !view.isShown) ? 0 : undefined }}>
        <ReactFlow
          id={isProductionDb ? `db-client-${sourceConnectionId}` : activeDiagram?.uid ? `erd-${activeDiagram.uid}` : undefined}
          nodes={pendingDiff ? diffNodesWithMode : styledNodes}
          edges={pendingDiff ? styledDiffEdges : styledEdges}
          onNodesChange={handleNodesChangeLocal}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onReconnectStart={handleReconnectStart}
          onReconnectEnd={handleReconnectEnd}
          onReconnect={handleReconnect}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodeClick={handleNodeClickLocal}
          onNodeDoubleClick={handleNodeDoubleClickLocal}
          onEdgeClick={handleEdgeClickLocal}
          onEdgeMouseEnter={handleEdgeMouseEnterLocal}
          onEdgeMouseLeave={handleEdgeMouseLeaveLocal}
          onEdgeContextMenu={comments && !pendingDiff ? handleEdgeContextMenuLocal : undefined}
          onPaneClick={handlePaneClickLocal}
          onMove={handleMoveLocal}
          colorMode={resolvedTheme}
          onlyRenderVisibleElements={nodes.length > ALWAYS_RENDERED_NODES}
          // Production DB ERD stays read-only for schema edits, but table positions are editable.
          nodesDraggable={!pendingDiff && !isLinking && (!isReadOnly || isProductionDb)}
          nodesConnectable={!pendingDiff && !isLinking && (!isReadOnly || (isProductionDb && isReconnecting))}
          elementsSelectable={!pendingDiff && (!isReadOnly || isProductionDb)}
          edgesReconnectable={!pendingDiff && !isLinking && (!isReadOnly || isProductionDb)}
          zoomOnDoubleClick={!isLinking}
          onNodeDragStart={handleNodeDragStartLocal}
          onNodeDragStop={handleNodeDragStopLocal}
          onMoveEnd={onMoveEnd}
          minZoom={0.1}
          maxZoom={2.5}
          defaultEdgeOptions={defaultEdgeOptions}
          connectionLineType={ConnectionLineType.SmoothStep}
          connectionLineStyle={connectionLineStyle}
          deleteKeyCode={null}
        >

          <Background variant={BackgroundVariant.Dots} gap={22} size={2} color="var(--canvas-dot)" />
        </ReactFlow>
        {names.tip}
      </div>

      {canEdit && <ERDDBMLDrawer open={panels.dbmlOpen && !pendingDiff} onClose={panels.closeDBML} />}

      {edgeContextMenu && (
        <ContextMenu open onOpenChange={(next) => { if (!next) setEdgeContextMenu(null); }}>
          <ContextMenuTrigger
            className="fixed size-px opacity-0"
            style={{ left: edgeContextMenu.x, top: edgeContextMenu.y }}
            onContextMenu={(event) => event.preventDefault()}
          />
          <ContextMenuContent anchor={edgeContextMenuAnchor}>
            <ContextMenuItem onClick={handleEdgeComment}>
              <MessageCircle aria-hidden="true" />
              Comment
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      )}

      {pendingDiff && <SchemaDiffOverlay
        diff={pendingDiff.diffResult}
        approvedIds={approvedChangeIds}
        showChecklist={showChecklist}
        label={pendingDiff.source === 'history' ? `Version ${pendingDiff.version} Preview`
          : pendingDiff.source === 'repository-compare' ? `Git Comparison · ${pendingDiff.sourceLabel}`
            : pendingDiff.source === 'repository' ? `Repository Schema · ${pendingDiff.sourceLabel}`
              : undefined}
        rejectLabel={pendingDiff.source === 'proposal' ? 'Reject All' : 'Close Preview'}
        canMerge={(!isReadOnly || (isProductionDb && pendingDiff.source === 'database')) && pendingDiff.source !== 'history' && pendingDiff.source !== 'repository-compare'}
        selectable={(!isReadOnly || (isProductionDb && pendingDiff.source === 'database')) && pendingDiff.source !== 'history' && pendingDiff.source !== 'repository-compare'}
        checklistTitle={pendingDiff.source === 'history' ? 'Changes in this version:' : 'Select changes to merge:'}
        onApprovedIdsChange={setApprovedChangeIds}
        onShowChecklistChange={setShowChecklist}
        onReject={handleRejectAll}
        onMerge={handleApplyMerge}
      />}
    </FileCanvas>
  );
  const routingNodes = pendingDiff ? diffNodesWithMode : nodes;
  const settledCanvas = useSettledERDCanvasSnapshot(React.useMemo(() => ({ nodes: routingNodes, edges: preview?.edges ?? edges }), [routingNodes, edges, preview]));
  const obstacles = React.useMemo(() => settledCanvas.nodes.map(node => ({ id: node.id, ...node.position, ...tableSize(node) })), [settledCanvas.nodes]);
  const activeEdgeId = hoveredEdgeId ?? edges.find(edge => edge.selected)?.id ?? null;
  const routedContent = <ERDRoutingContext.Provider value={obstacles}>
    <ERDEdgeLabels nodes={settledCanvas.nodes} edges={pendingDiff ? styledDiffEdges : settledCanvas.edges} tables={obstacles} activeId={activeEdgeId}>
      <ERDTableActionsContext.Provider value={tableActions}>
        <ActiveColumnsContext.Provider value={panels.activeColumns}>
          <div ref={areaRef} className="relative flex min-h-0 min-w-0 flex-1 flex-col" style={place.beside ? { paddingRight: place.beside } : undefined}>
            {content}
            {isPanelOpen && <ERDPanelContent
              panels={panels} place={place} nodes={nodes} edges={edges} canEdit={canEdit}
              onShowTable={isLinking ? pickTable : showTableOnCanvas} onPointAtTable={isLinking ? link.pointAt : undefined} onDuplicateTable={id => void duplicateTable(id)}
              onCommentOnTable={comments && (id => window.dispatchEvent(new CustomEvent(OPEN_COMMENT_EVENT, { detail: { type: 'table', id } })))}
              onViewRelationship={viewRelationship}
              relationshipActions={{
                onUpdate: handleEdgeUpdate, onSaveText: handleRelationshipUpdate, onMoveSide: handleEdgeFlip, onDelete: deleteEdge,
                onUpdateTable: handleEntityUpdate, onEditAgain: panels.editAgain, onUndo: undo, waitingEditRef: waitingTableEditRef,
              }}
            />}
          </div>
        </ActiveColumnsContext.Provider>
      </ERDTableActionsContext.Provider>
    </ERDEdgeLabels>
  </ERDRoutingContext.Provider>;
  return comments ? <ERDCommentsProvider config={comments}>{routedContent}</ERDCommentsProvider> : routedContent;
};

// Custom comparator: skip function props to prevent unnecessary re-renders
// from App.tsx's inline callbacks (save/sync cycle triggers re-render but
// shouldn't cause ReactFlow to re-initialize)
export const ERDView = React.memo(ERDViewComponent, (prev, next) => {
  // If we already have nodes, don't re-render just because isLoading flickers
  const loadingFlickered = prev.isLoading !== next.isLoading;
  const hasData = next.nodes.length > 0;
  const wasEmptyBefore = prev.nodes.length === 0;
  const shouldIgnoreLoading = loadingFlickered && hasData && !wasEmptyBefore;
  return (
    sameCanvasItems(prev.nodes, next.nodes) &&
    sameCanvasItems(prev.edges, next.edges) &&
    (shouldIgnoreLoading || prev.isLoading === next.isLoading) &&
    prev.isReadOnly === next.isReadOnly &&
    prev.isDbClient === next.isDbClient && prev.sourceConnectionId === next.sourceConnectionId &&
    prev.isActive === next.isActive &&
    prev.onAutoLayout === next.onAutoLayout && prev.onDatabaseSchemaApplied === next.onDatabaseSchemaApplied &&
    prev.comments?.projectId === next.comments?.projectId && prev.comments?.teamId === next.comments?.teamId && prev.comments?.fileId === next.comments?.fileId && prev.comments?.userId === next.comments?.userId &&
    prev.lastView === next.lastView &&
    prev.selectedNodeId === next.selectedNodeId &&
    prev.canUndo === next.canUndo &&
    prev.canRedo === next.canRedo &&
    prev.onMoveEnd === next.onMoveEnd &&
    prev.pendingErdDiffTrigger === next.pendingErdDiffTrigger &&
    prev.extractColumnIdFromHandle === next.extractColumnIdFromHandle &&
    prev.getRelationKey === next.getRelationKey &&
    prev.dedupeEdgesByRelation === next.dedupeEdgesByRelation
  );
});
