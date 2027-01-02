import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Background, BackgroundVariant, ReactFlow, ReactFlowProvider, useReactFlow, ViewportPortal, type Connection, type EdgeChange, type NodeChange } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { PrepareCommentAnchor, type CommentAnchor } from '@/components/diagram/ERDComments';
import { FileCanvas } from '@/components/FileCanvas';
import { OpeningFile } from '@/components/OpeningFile';
import { useAIAction } from '@/contexts/AIActionContext';
import { useFilePanes } from '@/contexts/FilePanesContext';
import { useIsMobile } from '@/hooks/use-mobile';
import { afterResize, useERDCanvasFocus } from '@/hooks/useERDCanvasFocus';
import { useERDFit } from '@/hooks/useERDFit';
import { useERDPanelPlace } from '@/hooks/useERDPanelPlace';
import { useFlowchartConnect } from '@/hooks/useFlowchartConnect';
import { useFlowchartContent } from '@/hooks/useFlowchartContent';
import { useFlowchartDeleteKey } from '@/hooks/useFlowchartDeleteKey';
import { useFlowchartEdits } from '@/hooks/useFlowchartEdits';
import { useFlowchartExport } from '@/hooks/useFlowchartExport';
import { useFlowchartHistoryShortcuts } from '@/hooks/useFlowchartHistoryShortcuts';
import { useFlowchartMarks } from '@/hooks/useFlowchartMarks';
import { useFlowchartPanels } from '@/hooks/useFlowchartPanels';
import { useGeneratedFlowchart } from '@/hooks/useGeneratedFlowchart';
import { useStyledFlowchart } from '@/hooks/useStyledFlowchart';
import { ALWAYS_RENDERED_NODES } from '@/lib/canvas-limits';
import { viewportBesidePanels } from '@/lib/canvas-panel-focus';
import { storedHasAnchor } from '@/lib/fileComments';
import { CONNECTOR_DEFAULTS, groupTitles, symbolName, symbolRect } from '@/lib/flowchart-links';
import { useWorkspace } from '@/providers/WorkspaceContext';
import type { Flowchart } from '@/types';
import { FlowchartEmptyHint } from '../flowchart/FlowchartEmptyHint';
import { FlowchartExportModal } from '../flowchart/FlowchartExportModal';
import { FlowchartPanel } from '../flowchart/FlowchartPanel';
import { FlowchartPreviewModal } from '../flowchart/FlowchartPreviewModal';
import { FlowchartSelectionMenu, type SelectionMenu } from '../flowchart/FlowchartSelectionMenu';
import { ConnectBanner, FlowchartOpenPanel, FlowchartToolbar } from '../flowchart/FlowchartToolbar';
import FlowchartNode, { FlowchartNodeActions, type FlowchartShape } from '../FlowchartNode';

const nodeTypes = { custom: FlowchartNode };
const CONFIRM_LABELS = { append: 'Confirm Append', insert: 'Confirm Insert', replace: 'Replace All' };

interface FlowchartViewProps {
  activeFlowchartId: number | string | null;
  activeFlowchart: Flowchart;
  handleFlowchartChange: (nodes: any[], edges: any[]) => void | Promise<unknown>;
  isReadOnly?: boolean;
  isLoading?: boolean;
  saveFlowchart?: (flowchart: any) => Promise<any>;
  triggerDebouncedSync?: () => void;
  /** Embedded Notes workspace: keep editing tools, omit file-level integrations. */
  companionMode?: boolean;
  commentsEnabled?: boolean;
}

const FlowchartCanvas = memo(({
  activeFlowchartId, activeFlowchart, handleFlowchartChange, isReadOnly = false, isLoading = false,
  saveFlowchart, triggerDebouncedSync, companionMode = false, commentsEnabled = false,
}: FlowchartViewProps) => {
  const { resolvedTheme, syncDrafts, hasPendingSyncs, isLocalSaving, waitingTableEditRef } = useWorkspace();
  const { setRightPanelMode } = useAIAction();
  const canEdit = !isReadOnly;
  const content = useFlowchartContent({ activeFlowchartId, activeFlowchart, handleFlowchartChange });
  const { nodes, edges, nodesRef, edgesRef, onNodesChange, onEdgesChange, undo, redo, canUndo, canRedo, startDrag, stopDrag } = content;
  const edits = useFlowchartEdits(content);

  // ── The panel and the view ──
  const isPhone = useIsMobile();
  const panes = useFilePanes();
  const isSplit = Boolean(panes?.desktop && panes.files.length === 2);
  const panels = useFlowchartPanels({
    nodes, edges, isPhone, startsOpen: !isSplit && !isPhone && !companionMode,
    onEdit: canEdit && !companionMode ? () => setRightPanelMode('closed') : undefined,
  });
  const { isOpen: isPanelOpen, panelRef, symbol, connector, openSymbol, openConnector, deselect } = panels;
  const place = useERDPanelPlace({ isOpen: isPanelOpen, isPhone, isSplit });
  const { setArea: setPlaceArea } = place;
  const canvasRef = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState<HTMLElement | null>(null);
  const areaRef = useCallback((element: HTMLElement | null) => { setArea(element); setPlaceArea(element); }, [setPlaceArea]);
  const camera = useERDCanvasFocus(canvasRef, symbolRect);
  const isOpening = isLoading && !activeFlowchart.data;
  const view = useERDFit({ canvasRef, area, camera, nodes, isReady: !isOpening && place.isMeasured, isPhone });
  const { reveal, goTo } = camera;
  const { refit, userMoved, fitView } = view;
  const coveredHeight = useCallback(() => panelRef.current?.dataset.side === 'sheet' ? panelRef.current.offsetHeight : 0, [panelRef]);

  // What the panel shows comes into view, also when the panel moves to another side.
  const shownIds = connector ? [connector.source, connector.target] : symbol ? [symbol.id] : [];
  const shownIdsRef = useRef(shownIds);
  shownIdsRef.current = shownIds;
  const shownKey = connector?.id ?? symbol?.id ?? null;
  useEffect(() => {
    if (!shownKey) return;
    if (isPhone) userMoved();
    afterResize(() => reveal(shownIdsRef.current, coveredHeight()));
  }, [shownKey, place.side, reveal, isPhone, userMoved, coveredHeight]);
  useEffect(() => { if (!isPanelOpen && !isPhone) afterResize(refit); }, [isPanelOpen, isPhone, refit]);
  const showSymbol = (id: string) => {
    panels.pointAt(id);
    userMoved();
    afterResize(() => goTo(id, coveredHeight()));
  };

  // ── What the user does on the canvas ──
  const marks = useFlowchartMarks(nodes, edges);
  const { clear: clearMarks } = marks;
  // Delete is then about what the panel shows.
  useEffect(() => { if (shownKey) clearMarks(); }, [shownKey, clearMarks]);
  const connecting = useFlowchartConnect({
    connect: edits.connect, onConnected: openConnector, canConnect: canEdit && nodes.length > 1,
    onStart: () => { clearMarks(); if (place.side !== 'right') panels.closePanel(); if (isPhone) afterResize(fitView); },
  });
  const [isAdding, setIsAdding] = useState(false);
  const [selectionMenu, setSelectionMenu] = useState<SelectionMenu | null>(null);
  const { getViewport, setViewport, getInternalNode } = useReactFlow();

  const addSymbol = (shape: FlowchartShape) => {
    const { x, y, zoom } = getViewport();
    const { width, height } = camera.canvasSize();
    connecting.stop();
    clearMarks();
    panels.openAdded(edits.addSymbol(shape, { x: (width / 2 - x) / zoom, y: (height / 2 - y) / zoom }));
    if (!isPhone) afterResize(refit);
  };
  const onConnect = ({ source, target, sourceHandle, targetHandle }: Connection) => {
    const id = edits.connect(source, target, { sourceHandle, targetHandle });
    if (id) openConnector(id);
  };
  const tidy = () => { edits.tidy(); afterResize(fitView); };
  const moveGroup = (title: string) => { deselect(); marks.markGroup(title); };

  const marksRef = useRef(marks);
  marksRef.current = marks;
  // A symbol inside a Shift+drag deletes all of them; any other symbol deletes only itself, also in a group that is being moved.
  const nodeActions = useMemo(() => !canEdit || companionMode ? {} : {
    requestDelete: (id: string) => edits.deleteSymbols(marksRef.current.boxIds.includes(id) ? marksRef.current.boxIds : [id]),
  }, [canEdit, companionMode, edits]);

  const generated = useGeneratedFlowchart({
    content, activeFlowchart, saveFlowchart, triggerDebouncedSync, isEnabled: !companionMode,
    onShown: () => { deselect(); fitView(); },
  });
  const exporting = useFlowchartExport(content, activeFlowchart.title, !companionMode);
  const isCanvasInUse = canEdit && !isOpening && !generated.pending && !exporting.preview;
  useFlowchartHistoryShortcuts(isCanvasInUse, undo, redo);
  useFlowchartDeleteKey(isCanvasInUse, area, () => {
    if (marks.ids.length > 0 && !companionMode) edits.deleteSymbols(marks.ids);
    else if (symbol) edits.deleteSymbols([symbol.id]);
    else if (connector) edits.deleteConnector(connector.id);
  });

  // ── Comments ──
  // The server rejects a comment anchor it has not saved yet (symbols added moments ago, or a template nobody has saved),
  // so before a new thread starts, save the canvas and push it unless the server already has that symbol.
  const prepareAnchor = async (anchor: CommentAnchor) => {
    if (isReadOnly || !saveFlowchart || !nodesRef.current.some(node => node.id === anchor.id)) return;
    if (storedHasAnchor(activeFlowchart.data, anchor) && !isLocalSaving && !hasPendingSyncs) return;
    await saveFlowchart({ ...activeFlowchart, data: JSON.stringify({ nodes: nodesRef.current, edges: edgesRef.current }) });
    await syncDrafts();
  };
  // NOT-001.4: opening a symbol's comment centres the symbol; one deleted since then leaves the view as it is.
  // BUG-076: centred in the part of the canvas the floating Comments panel leaves visible.
  const fileId = String(activeFlowchart.uid ?? activeFlowchart.id);
  useEffect(() => {
    const onCommentAnchorSelected = (event: Event) => {
      const detail = (event as CustomEvent<{ fileId?: string; id?: string }>).detail;
      const node = detail?.id && detail.fileId === fileId ? getInternalNode(detail.id) : undefined;
      if (!node || !canvasRef.current) return;
      const { x, y } = node.internals.positionAbsolute;
      const center = { x: x + (node.measured.width ?? 0) / 2, y: y + (node.measured.height ?? 0) / 2 };
      userMoved();
      void setViewport(viewportBesidePanels(canvasRef.current, center, getViewport().zoom), { duration: 0 });
    };
    window.addEventListener('flowchart-comment-anchor-selected', onCommentAnchorSelected);
    return () => window.removeEventListener('flowchart-comment-anchor-selected', onCommentAnchorSelected);
  }, [fileId, getInternalNode, getViewport, setViewport, userMoved]);

  // ── What React Flow draws ──
  const { linking } = connecting;
  const from = linking?.from ?? null;
  const focus = useMemo(() => from ? { symbols: new Set([from]), connectors: new Set<string>() } : panels.focus, [from, panels.focus]);
  const { styledNodes, styledEdges } = useStyledFlowchart({
    nodes, edges, focus, isMarked: marks.isMarked, openId: symbol?.id ?? null, isReadOnly,
    // `commentsEnabled` is never set on a public link; a read-only Team viewer may still comment.
    canComment: commentsEnabled && !companionMode,
  });
  const { onSelect } = marks;
  const handleNodesChange = useCallback((changes: NodeChange<(typeof nodes)[number]>[]) => {
    onSelect(changes);
    const others = changes.filter(change => change.type !== 'select');
    if (others.length > 0) onNodesChange(others);
  }, [onSelect, onNodesChange]);
  const handleEdgesChange = useCallback((changes: EdgeChange[]) => {
    const others = changes.filter(change => change.type !== 'select');
    if (others.length > 0) onEdgesChange(others);
  }, [onEdgesChange]);

  if (isOpening) return <OpeningFile name={activeFlowchart.title} />;

  return (
    <div ref={areaRef} className="relative flex min-h-0 min-w-0 flex-1 flex-col" style={place.beside ? { paddingRight: place.beside } : undefined}>
      <FileCanvas>
        <PrepareCommentAnchor prepare={prepareAnchor} />
        {!isPhone && !isPanelOpen && <FlowchartOpenPanel count={nodes.length} onOpen={() => panels.openList('symbols')} />}
        {linking && <ConnectBanner from={from && symbolName(nodes.find(({ id }) => id === from))} onCancel={connecting.stop} />}
        {!(isPhone && isPanelOpen) && <FlowchartToolbar
          canEdit={canEdit} isPhone={isPhone} symbolCount={nodes.length} onOpenSymbols={() => panels.openList('symbols')}
          isAdding={isAdding} onAddingChange={setIsAdding} onAdd={addSymbol}
          isConnecting={linking !== null} onConnect={connecting.toggle} onTidy={tidy}
          groups={exporting.groups} onMoveGroup={moveGroup} onClear={edits.clear}
          undo={undo} redo={redo} canUndo={canUndo} canRedo={canRedo} zoom={view}
        />}
        {isCanvasInUse && nodes.length === 0 && <FlowchartEmptyHint onAddSymbol={() => setIsAdding(true)} />}
        <div ref={canvasRef} className="min-h-0 flex-1" style={{ opacity: nodes.length > 0 && !view.isShown ? 0 : undefined }}>
          <FlowchartNodeActions.Provider value={nodeActions}>
            <ReactFlow
              id={activeFlowchartId ? `flowchart-${activeFlowchartId}` : undefined}
              nodes={styledNodes}
              edges={styledEdges}
              onNodesChange={handleNodesChange}
              onEdgesChange={handleEdgesChange}
              onConnect={onConnect}
              onReconnect={(edge, connection) => edits.reconnect(edge.id, connection)}
              defaultEdgeOptions={CONNECTOR_DEFAULTS}
              // React Flow also calls these two for a drag of the frame around marked symbols.
              onNodeDragStart={startDrag}
              onNodeDragStop={stopDrag}
              nodeTypes={nodeTypes}
              onNodeClick={(event, node) => {
                if (event.shiftKey || event.metaKey || event.ctrlKey) return;
                clearMarks();
                if (!connecting.choose(node.id)) openSymbol(node.id);
              }}
              onEdgeClick={(_, edge) => { if (linking) return; clearMarks(); openConnector(edge.id); }}
              onPaneClick={() => { clearMarks(); deselect(); }}
              onSelectionContextMenu={(event, selection) => {
                event.preventDefault();
                if (nodeActions.requestDelete && selection.length > 0) setSelectionMenu({ x: event.clientX, y: event.clientY, ids: selection.map(({ id }) => id) });
              }}
              // A plain drag marks nothing, or Delete would remove the symbol that was moved instead of the one in the panel.
              selectNodesOnDrag={false}
              deleteKeyCode={null}
              colorMode={resolvedTheme}
              onlyRenderVisibleElements={nodes.length > ALWAYS_RENDERED_NODES}
              nodesDraggable={canEdit}
              nodesConnectable={canEdit && !linking}
              elementsSelectable={canEdit}
              minZoom={0.1}
              maxZoom={2.5}
              onMove={event => { if (event) userMoved(); }}
            >
              <Background variant={BackgroundVariant.Dots} gap={22} size={2} color="var(--canvas-dot)" />
              {marks.frame && <ViewportPortal>
                <div
                  className="pointer-events-none absolute rounded-lg border-2 border-dashed border-info bg-info/5"
                  style={{ transform: `translate(${marks.frame.x}px, ${marks.frame.y}px)`, width: marks.frame.width, height: marks.frame.height }}
                />
              </ViewportPortal>}
            </ReactFlow>
          </FlowchartNodeActions.Provider>
        </div>
        <FlowchartSelectionMenu menu={selectionMenu} onDelete={edits.deleteSymbols} onClose={() => setSelectionMenu(null)} />
      </FileCanvas>
      {isPanelOpen && <FlowchartPanel
        nodes={nodes} edges={edges} panels={panels} place={place} edits={canEdit ? edits : undefined} waitingEditRef={waitingTableEditRef}
        onShowSymbol={showSymbol} onConnect={connecting.start}
      />}

      {generated.pending && <FlowchartPreviewModal
        nodes={generated.pending.nodes} edges={generated.pending.edges} mode={generated.pending.mode} existingNodes={nodes} existingEdges={edges}
        onConfirm={generated.confirm} onCancel={generated.cancel} confirmLabel={CONFIRM_LABELS[generated.pending.mode]}
        canvasGroups={generated.pending.mode === 'replace' ? groupTitles(nodes) : []}
      />}
      {exporting.preview && <FlowchartExportModal {...exporting.preview} onCancel={exporting.close} />}
    </div>
  );
});

// ERD and Flowchart must not share React Flow's live nodes or renderer registry.
export const FlowchartView = memo((props: FlowchartViewProps) => (
  <ReactFlowProvider key={props.activeFlowchartId}>
    <FlowchartCanvas {...props} />
  </ReactFlowProvider>
));
