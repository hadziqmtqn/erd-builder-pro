import { useCallback, useRef } from 'react';
import { DraftType } from '../types';
import { BroadcastMessageType } from './useBroadcastChannel';
import { HELD_EDIT_RETRY_MS, type OpenFileEdits } from '../lib/open-file-edits';

// ──────────────────────────────────────────
// Props
// ──────────────────────────────────────────
export interface UseFlowchartChangeHandlerParams {
  activeFlowchartId: string | number | null;
  /** Refs managed by parent — shared across hooks */
  isIncomingSyncRef: React.MutableRefObject<boolean>;
  flowchartsRef: React.MutableRefObject<any[]>;
  lastLoadedFlowchartIdRef: React.MutableRefObject<any>;
  /** Timestamp of last save — shared across all document types for focus fetch throttling */
  lastSaveCallRef: React.MutableRefObject<number>;
  /** Parent state setters */
  setIsLocalSaving: (val: boolean) => void;
  saveFlowchart: (flowchart: any) => Promise<any>;
  setFlowcharts: React.Dispatch<React.SetStateAction<any[]>>;
  broadcastMessage: (type: any, draftType: any, id: any) => void;
  triggerDebouncedSync: () => void;
  /** Parent state values */
  isFlowchartItemLoading: boolean;
  edits: OpenFileEdits;
}

// ──────────────────────────────────────────
// Return type
// ──────────────────────────────────────────
export interface UseFlowchartChangeHandlerReturn {
  /** Gives the write of the local draft, which is false when the browser did not store it. */
  handleFlowchartChange: (nodesData: any[], edgesData: any[]) => void | Promise<unknown>;
  /** Timeout ref for auto-save — shared with useAutoSave for flushPendingSaves */
  flowchartsSaveTimeoutRef: React.MutableRefObject<NodeJS.Timeout | null>;
  /** Drops the edit of this flowchart that is not uploaded yet */
  cancelPendingFlowchartSave: (id: string) => void;
}

// ──────────────────────────────────────────
// Hook
// ──────────────────────────────────────────
/**
 * Manages flowchart content change lifecycle with debounced auto-save.
 *
 * Extracted from App.tsx to keep flowchart-specific saving logic contained.
 */
export function useFlowchartChangeHandler(params: UseFlowchartChangeHandlerParams): UseFlowchartChangeHandlerReturn {
  const {
    activeFlowchartId,
    isIncomingSyncRef,
    flowchartsRef,
    lastLoadedFlowchartIdRef,
    lastSaveCallRef,
    setIsLocalSaving,
    saveFlowchart,
    setFlowcharts,
    broadcastMessage,
    triggerDebouncedSync,
    isFlowchartItemLoading,
    edits,
  } = params;

  const flowchartsSaveTimeout = useRef<NodeJS.Timeout | null>(null);

  const handleFlowchartChange = useCallback((nodesData: any[], edgesData: any[]) => {
    if (!activeFlowchartId) return;

    // Prevent loop: If this change came from another tab's sync, DON'T save it back
    if (isIncomingSyncRef.current) return;

    const flowchartId = activeFlowchartId;
    const dataString = JSON.stringify({ nodes: nodesData, edges: edgesData });

    // Opening a file replays its stored data here; saving it again would bump the version and tell other
    // editors about a change nobody made (BUG-023).
    const stored = flowchartsRef.current.find(f => String(f.id) === String(flowchartId) || (f.uid && String(f.uid) === String(flowchartId)));
    if (stored?.data === dataString) return;
    // The canvas also reports itself while the file is still loading. That empty canvas is not the file's content (BUG-204).
    if (stored && stored.data === undefined) return;

    edits.revision += 1;
    edits.loaded = null;

    // Before the page has rendered this edit, a save that starts now has to find it here.
    flowchartsRef.current = flowchartsRef.current.map(f => f === stored ? { ...f, data: dataString } : f);
    // Skip if data hasn't actually changed (prevents re-render loop)
    setFlowcharts(prev => {
      const existing = prev.find(f => String(f.id) === String(flowchartId) || (f.uid && String(f.uid) === String(flowchartId)));
      if (existing && existing.data === dataString) return prev;
      return prev.map(f => String(f.id) === String(flowchartId) || (f.uid && String(f.uid) === String(flowchartId)) ? { ...f, data: dataString } : f);
    });

    setIsLocalSaving(true);
    if (flowchartsSaveTimeout.current) clearTimeout(flowchartsSaveTimeout.current);
    edits.waiting = null;

    // SAFETY: Flowchart ID Validation Guard
    if (lastLoadedFlowchartIdRef.current !== activeFlowchartId) return;

    // Write the local draft now: a reload inside the delay below used to drop the last edit (BUG-047).
    // The timer saves again with the latest title before it uploads.
    let writing: Promise<unknown> | undefined;
    if (stored && !isFlowchartItemLoading && edits.replacing !== String(flowchartId)) {
      writing = edits.writing = Promise.resolve(saveFlowchart({ ...stored, data: dataString }));
    }

    const save = async () => {
      // Load latest or Restore version is replacing this flowchart: it drops this edit once the new content is on screen,
      // and lets it go on when that content could not be loaded (BUG-191).
      if (edits.replacing === String(flowchartId)) {
        flowchartsSaveTimeout.current = setTimeout(save, HELD_EDIT_RETRY_MS);
        return;
      }
      const timer = flowchartsSaveTimeout.current;
      edits.waiting = null;
      // SAFETY: a flowchart that is still being opened shows an empty canvas, which must never be saved. A refresh does
      // not count: it keeps the edit on screen.
      if (isFlowchartItemLoading) { setIsLocalSaving(false); return; }

      const currentFlowchart = flowchartsRef.current.find(f => String(f.id) === String(flowchartId) || (f.uid && String(f.uid) === String(flowchartId)));
      if (!currentFlowchart) return;

      const writing = Promise.resolve(saveFlowchart({
        ...currentFlowchart,
        data: dataString
      }));
      edits.writing = writing;
      const isSaved = await writing !== false;
      lastSaveCallRef.current = Date.now();
      if (!isSaved && flowchartsSaveTimeout.current === timer) {
        // The edit goes on waiting, so that no reload replaces it. `FailedSaves` tries it again (BUG-200).
        flowchartsSaveTimeout.current = null;
        edits.waiting = String(flowchartId);
      }
      setIsLocalSaving(false);
      if (!isSaved) return;
      triggerDebouncedSync();
      broadcastMessage(BroadcastMessageType.DRAFT_UPDATED, DraftType.FLOWCHART, flowchartId);
    };
    edits.waiting = String(flowchartId);
    flowchartsSaveTimeout.current = setTimeout(save, 1500);
    return writing;
  }, [activeFlowchartId, saveFlowchart, setFlowcharts, triggerDebouncedSync, isFlowchartItemLoading, edits, broadcastMessage, isIncomingSyncRef, flowchartsRef, lastLoadedFlowchartIdRef, lastSaveCallRef, setIsLocalSaving]);

  const cancelPendingFlowchartSave = useCallback((id: string) => {
    if (edits.waiting !== id) return;
    if (flowchartsSaveTimeout.current) clearTimeout(flowchartsSaveTimeout.current);
    flowchartsSaveTimeout.current = null;
    edits.waiting = null;
    setIsLocalSaving(false);
  }, [edits, setIsLocalSaving]);

  return { handleFlowchartChange, flowchartsSaveTimeoutRef: flowchartsSaveTimeout, cancelPendingFlowchartSave };
}
