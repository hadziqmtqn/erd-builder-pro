import { useEffect, useLayoutEffect, useRef } from 'react';
import { Node, Edge } from '@xyflow/react';
import { Entity, DraftType } from '@/types';
import { getDraftOwner } from '@/lib/localPersistence';
import type { OpenFileEdits } from '@/lib/open-file-edits';
import { BroadcastMessageType } from './useBroadcastChannel';
import type { FlushOptions } from './useSaveBeforeLeaving';

export interface UseAutoSaveParams {
  saveCounter: number;
  isLocalSavingRef: { current: boolean };
  lastLoadedDiagramIdRef: { current: number | string | null };
  lastSaveCallRef: { current: number };
  isAuthenticated: boolean | null;
  isGuest: boolean;
  view: string;
  isPublicView: boolean;
  activeDiagramId: any;
  viewportRef: { current: any };
  saveDiagram: (nodes: Node<Entity>[], edges: Edge[], viewport: any) => Promise<void | boolean>;
  /** Whether the last save already wrote exactly this canvas. */
  isCanvasSaved: (nodes: Node<Entity>[], edges: Edge[]) => boolean;
  setIsLocalSaving: (val: boolean) => void;
  triggerDebouncedSync: () => void;
  broadcastMessage: (type: any, draftType: any, id: any) => void;
  isRefreshing: boolean;
  isERDItemLoading: boolean;
  // For visibility change flush
  activeNoteUid: any;
  notes: any[];
  saveNote: (note: any) => Promise<boolean>;
  activeDrawingId: any;
  drawings: any[];
  /** Also turns the "Saving" state off, once no stroke waits (`useDrawingChangeHandler`). */
  saveDrawing: (drawing: any) => Promise<boolean>;
  activeFlowchartId: any;
  /** The newest content, also of an edit that the page has not rendered yet. */
  flowchartsRef: { current: any[] };
  saveFlowchart: (flowchart: any) => Promise<any>;
  // For flushPendingSaves
  flowchartsSaveTimeoutRef: { current: NodeJS.Timeout | null };
  flowchartEdits: OpenFileEdits;
  syncDrafts: () => Promise<void>;
  nodes: Node<Entity>[];
  edges: Edge[];
}

export function useAutoSave(params: UseAutoSaveParams) {
  const {
    saveCounter,
    isLocalSavingRef,
    lastLoadedDiagramIdRef,
    lastSaveCallRef,
    isAuthenticated, isGuest, view, isPublicView,
    activeDiagramId, nodes, edges, viewportRef,
    saveDiagram, isCanvasSaved, setIsLocalSaving, triggerDebouncedSync, broadcastMessage,
    isRefreshing, isERDItemLoading,
    activeNoteUid, notes, saveNote,
    activeDrawingId, drawings, saveDrawing,
    activeFlowchartId, flowchartsRef, saveFlowchart,
    flowchartsSaveTimeoutRef, flowchartEdits,
    syncDrafts,
  } = params;

  /** The timer of the newest ERD edit. A save that ends after a newer edit must leave the "Saving" state on. */
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // 🛡️ Track last processed saveCounter to skip effect on diagram navigation (no actual edits)
  const lastProcessedCounterRef = useRef(0);

  /** Saves this canvas, unless a direct save (table editor, drag, delete) already wrote it. False when it could not be saved. */
  const saveCanvas = async (canvasNodes: Node<Entity>[], canvasEdges: Edge[]) =>
    isCanvasSaved(canvasNodes, canvasEdges) || await saveDiagram(canvasNodes, canvasEdges, viewportRef.current) !== false;

  // Emergency Flush: Save immediately when switching tabs or minimizing
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && isLocalSavingRef.current) {
        if (view === 'erd' && activeDiagramId) {
          const timer = saveTimeoutRef.current;
          saveCanvas(nodes, edges).then(isSaved => {
            if (saveTimeoutRef.current === timer) setIsLocalSaving(false);
            if (!isSaved) return;
            triggerDebouncedSync();
          });
        } else if (view === 'notes' && activeNoteUid) {
          const n = notes.find(n => String(n.uid) === String(activeNoteUid));
          if (n) {
            saveNote(n).then(isSaved => {
              setIsLocalSaving(false);
              if (isSaved === false) return;
              triggerDebouncedSync();
            });
          }
        } else if (view === 'drawings' && activeDrawingId) {
          const d = drawings.find(d => String(d.id) === String(activeDrawingId) || String(d.uid) === String(activeDrawingId));
          if (d) {
            saveDrawing(d).then(isSaved => { if (isSaved) triggerDebouncedSync(); });
          }
        } else if (view === 'flowchart' && activeFlowchartId) {
          const f = flowchartsRef.current.find(f => String(f.id) === String(activeFlowchartId) || (f.uid && String(f.uid) === String(activeFlowchartId)));
          if (f) {
            saveFlowchart(f).then(isSaved => {
              setIsLocalSaving(false);
              if (isSaved === false) return;
              triggerDebouncedSync();
            });
          }
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [
    view, activeDiagramId, activeNoteUid, activeDrawingId, activeFlowchartId,
    nodes, edges, saveDiagram, saveNote, saveDrawing, saveFlowchart,
    triggerDebouncedSync, notes, drawings, flowchartsRef,
    isLocalSavingRef, setIsLocalSaving, viewportRef,
  ]);

  // 🔄 Track nodes/edges via refs to avoid re-triggering the effect on every change
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  useEffect(() => { nodesRef.current = nodes; }, [nodes]);
  useEffect(() => { edgesRef.current = edges; }, [edges]);

  // ERD Auto-save
  useEffect(() => {
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);

    // 🛡️ Guard 1: Only trigger if saveCounter actually changed
    if (saveCounter === lastProcessedCounterRef.current) return;

    // Keep the counter pending until the open diagram is ready. The sidebar list's
    // loading state is unrelated: it may never load on a direct /diagrams/:id visit.
    if (!activeDiagramId || isRefreshing || isERDItemLoading) return;

    if (!((isAuthenticated || isGuest) && view === 'erd' && !isPublicView)) {
      lastProcessedCounterRef.current = saveCounter;
      return;
    }

    setIsLocalSaving(true);

    const timer = setTimeout(async () => {
      // Only consume the counter once the timer really fires. If a dependency change
      // cancels this timer first, the next run must still see the edit as pending.
      lastProcessedCounterRef.current = saveCounter;

      if (lastLoadedDiagramIdRef.current !== activeDiagramId) {
        setIsLocalSaving(false);
        return;
      }

      if (isRefreshing || isERDItemLoading) {
        setIsLocalSaving(false);
        return;
      }

      if (nodesRef.current.length === 0) {
        setIsLocalSaving(false);
        return;
      }

      const isSaved = await saveCanvas(nodesRef.current, edgesRef.current);
      lastSaveCallRef.current = Date.now();
      if (saveTimeoutRef.current === timer) setIsLocalSaving(false);
      // `FailedSaves` has the canvas now, and tries it again (BUG-200).
      if (!isSaved) return;
      triggerDebouncedSync();
      broadcastMessage(BroadcastMessageType.DRAFT_UPDATED, DraftType.ERD, activeDiagramId);
    }, 800);
    saveTimeoutRef.current = timer;
    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
      setIsLocalSaving(false);
    };
  }, [
    saveCounter, activeDiagramId, isAuthenticated, isGuest, view, saveDiagram,
    isPublicView, triggerDebouncedSync, broadcastMessage,
    isRefreshing, isERDItemLoading,
  ]);

  // Leaving the file or the page cancels the timer above, so its waiting edit is saved here, with the canvas and the
  // file of the last commit (BUG-199). React can show the next page before it has rendered an edit of the table editor
  // that was already saved: `sentCanvasRef` holds that newer canvas, so that the older one is not saved over it. The
  // effect below runs only once that edit is rendered, and from then on the last commit has the edit too. The edit of a
  // relationship changes only the edges.
  const sentCanvasRef = useRef<{ id: unknown; nodes: Node<Entity>[]; edges: Edge[] } | null>(null);
  useEffect(() => { sentCanvasRef.current = null; }, [nodes, edges]);
  const saveOnLeaveRef = useRef(() => {});
  useEffect(() => {
    const owner = getDraftOwner();
    saveOnLeaveRef.current = () => {
      const sent = sentCanvasRef.current?.id === activeDiagramId ? sentCanvasRef.current : null;
      if ((saveCounter === lastProcessedCounterRef.current && !sent) || view !== 'erd' || isPublicView || !activeDiagramId) return;
      if (isERDItemLoading || lastLoadedDiagramIdRef.current !== activeDiagramId || nodes.length === 0) return;
      // After a sign-out the draft would have no owner, and the next user of this browser would get it. `AuthProvider` sets
      // the owner while it renders, so before the commit that removes the workspace and runs this.
      if (getDraftOwner() !== owner) return;
      lastProcessedCounterRef.current = saveCounter;
      const canvas = sent ?? { nodes, edges };
      void saveCanvas(canvas.nodes, canvas.edges).then(isSaved => {
        if (!isSaved) return;
        lastSaveCallRef.current = Date.now();
        triggerDebouncedSync();
        broadcastMessage(BroadcastMessageType.DRAFT_UPDATED, DraftType.ERD, activeDiagramId);
      });
    };
  });
  // A layout effect is cleaned up before the table editor closes: a click that still waits there is saved after this
  // canvas, not under it.
  useLayoutEffect(() => () => saveOnLeaveRef.current(), [activeDiagramId, view]);

  /** Saves a flowchart in place of its timer. Its edit waits until it is saved, or a newer one took its place (BUG-191). */
  async function flushFlowchart(id: string | number) {
    const timer = flowchartsSaveTimeoutRef.current;
    if (timer) clearTimeout(timer);
    const f = flowchartsRef.current.find(f => String(f.id) === String(id) || (f.uid && String(f.uid) === String(id)));
    if (f && !await saveFlowchart(f)) {
      // Its edit waits for `FailedSaves` now, not for a timer (BUG-200).
      if (flowchartsSaveTimeoutRef.current === timer) flowchartsSaveTimeoutRef.current = null;
      throw new Error('Could not save the flowchart.');
    }
    if (!f && view === 'flowchart') throw new Error('Could not save the flowchart.');
    if (flowchartsSaveTimeoutRef.current === timer) flowchartEdits.waiting = null;
  }

  async function flushPendingSaves(options: FlushOptions = {}) {
    if (!isLocalSavingRef.current) return;

    const timer = saveTimeoutRef.current;
    if (timer) clearTimeout(timer);
    // The text of a Note that waits for its timer was saved before this, by `saveNoteNow`.

    try {
      if (view === 'erd' && activeDiagramId) {
        const isSaved = await saveCanvas(nodes, edges);
        if (lastProcessedCounterRef.current !== saveCounter) {
          // Its timer no longer runs. Left pending, this edit would save the file that opens next.
          lastProcessedCounterRef.current = saveCounter;
          if (isSaved) broadcastMessage(BroadcastMessageType.DRAFT_UPDATED, DraftType.ERD, activeDiagramId);
        }
        if (!isSaved) {
          // `FailedSaves` has the canvas now, and tries it again (BUG-200).
          if (saveTimeoutRef.current === timer) saveTimeoutRef.current = null;
          throw new Error('Could not save the diagram.');
        }
      } else if (view === 'notes' && activeNoteUid) {
        const n = notes.find(n => String(n.uid) === String(activeNoteUid));
        if (!n || !await saveNote(n)) throw new Error('Could not save the note.');
      } else if (view === 'drawings' && activeDrawingId) {
        const d = drawings.find(d => String(d.id) === String(activeDrawingId) || String(d.uid) === String(activeDrawingId));
        if (!d || !await saveDrawing(d)) throw new Error('Could not save the drawing.');
      }
      // After Back, the route already shows another page while the edit of the flowchart still waits.
      const flowchartId = view === 'flowchart' ? activeFlowchartId : flowchartEdits.waiting;
      if (flowchartId) await flushFlowchart(flowchartId);
    } catch (err) {
      console.warn('[AutoSave] Flush save failed:', err);
      throw err;
    }

    lastSaveCallRef.current = Date.now();
    if (view !== 'drawings' && saveTimeoutRef.current === timer) setIsLocalSaving(false);
    if (options.upload !== false) await syncDrafts();
    // The canvas can still be edited during the save and the upload: save that edit too before the file is left.
    if (saveTimeoutRef.current !== timer) await flushPendingSavesRef.current(options);
  }

  const flushPendingSavesRef = useRef(flushPendingSaves);
  flushPendingSavesRef.current = flushPendingSaves;

  return {
    saveTimeoutRef,
    sentCanvasRef,
    flushPendingSaves,
  };
}
