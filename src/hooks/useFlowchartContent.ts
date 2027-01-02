import { useCallback, useEffect, useRef } from 'react';
import { useEdgesState, useNodesState, type Edge } from '@xyflow/react';
import { normalizeFlowchartCanvas } from '@/lib/flowchart-canvas';
import type { FlowchartSymbol } from '@/lib/flowchart-links';
import { onReplacedContent } from '@/lib/open-file-edits';
import { useWorkspace } from '@/providers/WorkspaceContext';
import type { Flowchart } from '@/types';
import { useUndoRedo } from './useUndoRedo';
import { useUndoToast } from './useUndoToast';

interface FlowchartContentParams {
  activeFlowchartId: number | string | null;
  activeFlowchart: Flowchart;
  handleFlowchartChange: (nodes: any[], edges: any[]) => void | Promise<unknown>;
}

function parse(raw: unknown): { nodes?: unknown; edges?: unknown } {
  if (raw && typeof raw === 'object') return raw;
  try {
    return (typeof raw === 'string' && JSON.parse(raw)) || {};
  } catch {
    return {};
  }
}

/** What is on the canvas of one flowchart: loading it, saving it, and its Undo history. */
export function useFlowchartContent({ activeFlowchartId, activeFlowchart, handleFlowchartChange }: FlowchartContentParams) {
  const { flowchartEdits } = useWorkspace();
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowchartSymbol>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  nodesRef.current = nodes;
  edgesRef.current = edges;
  const isLoadingRef = useRef(true);
  const isDraggingRef = useRef(false);
  /** Generated content is on screen that the file does not have yet, so a load must not replace it. */
  const isGeneratedRef = useRef(false);
  const undoToast = useUndoToast();
  const history = useUndoRedo(undoToast.forget);
  const { takeSnapshot, clearHistory } = history;

  const dataRef = useRef(activeFlowchart.data);
  dataRef.current = activeFlowchart.data;
  const changeRef = useRef(handleFlowchartChange);
  useEffect(() => { changeRef.current = handleFlowchartChange; }, [handleFlowchartChange]);
  const sentRef = useRef<string | null>(null);
  const save = useCallback((nextNodes: FlowchartSymbol[], nextEdges: Edge[]) => {
    sentRef.current = JSON.stringify({ nodes: nextNodes, edges: nextEdges });
    return changeRef.current(nextNodes, nextEdges);
  }, []);

  const show = useCallback((nextNodes: FlowchartSymbol[], nextEdges: Edge[]) => {
    nodesRef.current = nextNodes;
    edgesRef.current = nextEdges;
    setNodes(nextNodes);
    setEdges(nextEdges);
  }, [setNodes, setEdges]);
  /**
   * One edit, which is one step of Undo. It is saved at once, because the editor of the panel sends the text that is
   * still typed there while the file closes, when nothing is rendered anymore (BUG-188).
   */
  const apply = useCallback((nextNodes: FlowchartSymbol[], nextEdges: Edge[]) => {
    takeSnapshot(nodesRef.current, edgesRef.current);
    show(nextNodes, nextEdges);
    return save(nextNodes, nextEdges);
  }, [takeSnapshot, show, save]);

  const travel = useCallback((go: typeof history.undo) => {
    const state = go(nodesRef.current, edgesRef.current);
    if (state) show(state.nodes, state.edges);
  }, [show]);
  const { undo: undoStep, redo: redoStep } = history;
  const undo = useCallback(() => travel(undoStep), [travel, undoStep]);
  const redo = useCallback(() => travel(redoStep), [travel, redoStep]);
  undoToast.undoRef.current = undo;

  // Generated content keeps the canvas from later loads, but not from a version that takes its place (BUG-191).
  const flowchartUid = String(activeFlowchart.uid ?? activeFlowchartId);
  useEffect(() => onReplacedContent(flowchartUid, () => { isGeneratedRef.current = false; }), [flowchartUid]);

  // The content arrives after the file was opened, and again with every save and reload.
  useEffect(() => {
    if (activeFlowchart.data === JSON.stringify({ nodes: nodesRef.current, edges: edgesRef.current })) {
      isLoadingRef.current = false;
      return;
    }
    isLoadingRef.current = true;
    sentRef.current = null;
    if (!isGeneratedRef.current) {
      // A new or unreadable flowchart starts empty (ERD-007.6).
      const parsed = parse(activeFlowchart.data);
      const canvas = normalizeFlowchartCanvas(Array.isArray(parsed.nodes) ? parsed.nodes : [], Array.isArray(parsed.edges) ? parsed.edges : []);
      show(canvas.nodes, canvas.edges);
      // Undo must not bring back what this content replaced. This canvas's own saved edits stay in the history (BUG-207).
      if (activeFlowchart.data === flowchartEdits?.loaded) clearHistory();
    }
    // The effect below sees the loaded content first, and that is not an edit.
    const timer = setTimeout(() => { isLoadingRef.current = false; }, 0);
    return () => { clearTimeout(timer); isLoadingRef.current = false; };
  }, [activeFlowchartId, activeFlowchart.data]);

  // Saves what Undo, Redo and React Flow changed.
  useEffect(() => {
    if (isLoadingRef.current || isDraggingRef.current) return;
    const data = JSON.stringify({ nodes, edges });
    // The canvas settling on the content it just loaded is not an edit; saving it would signal other editors (BUG-023).
    if (data === dataRef.current || data === sentRef.current) return;
    void save(nodes, edges);
  }, [nodes, edges, save]);

  const startDrag = useCallback(() => {
    isDraggingRef.current = true;
    takeSnapshot(nodesRef.current, edgesRef.current);
  }, [takeSnapshot]);
  const stopDrag = useCallback(() => {
    isDraggingRef.current = false;
    if (nodesRef.current.length > 0 || edgesRef.current.length > 0) void save(nodesRef.current, edgesRef.current);
  }, [save]);

  return {
    nodes, edges, nodesRef, edgesRef, isDraggingRef, isGeneratedRef, onNodesChange, onEdgesChange,
    takeSnapshot, show, save, apply, undo, redo, canUndo: history.canUndo, canRedo: history.canRedo, startDrag, stopDrag, undoToast,
  };
}
export type FlowchartContent = ReturnType<typeof useFlowchartContent>;
