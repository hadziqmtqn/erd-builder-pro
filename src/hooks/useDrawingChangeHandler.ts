import { useCallback, useRef } from 'react';
import { DraftType } from '../types';
import { BroadcastMessageType } from './useBroadcastChannel';

/** A pause this long in the drawing saves it. */
const PAUSE = 1500;
/** The first stroke after a quiet time is saved this soon. */
const FIRST_SAVE = 300;
/** While the user keeps drawing, the file is saved at least this often. */
const MAX_INTERVAL = 3000;
/** How often a save that waits for a reload looks again. */
const RELOAD_CHECK = 300;

export interface UseDrawingChangeHandlerParams {
  activeDrawingId: string | null;
  /** The newest files, also before the next render (`useDrawings`). */
  drawingsRef: React.MutableRefObject<any[]>;
  isDrawingSaved: (uid: string) => boolean;
  /** Timestamp of last save — shared across all document types for focus fetch throttling */
  lastSaveCallRef: React.MutableRefObject<number>;
  setIsLocalSaving: (val: boolean) => void;
  saveDrawing: (drawing: any) => Promise<boolean>;
  setDrawings: React.Dispatch<React.SetStateAction<any[]>>;
  broadcastMessage: (type: any, draftType: any, id: any) => void;
  triggerDebouncedSync: () => void;
  isRefreshing: boolean;
}

export interface UseDrawingChangeHandlerReturn {
  handleDrawingChange: (data: string) => void;
  /**
   * Saves every waiting stroke now, including those drawn meanwhile. False when that failed; it is tried again later.
   * Turns the "Saving" state off only when no stroke waits: during a reload some still can, so callers leave it alone.
   */
  saveDrawingNow: () => Promise<boolean>;
}

const isDrawing = (uid: string) => (drawing: any) =>
  String(drawing.id) === uid || (drawing.uid && String(drawing.uid) === uid);

/**
 * Saves what is drawn (BUG-184). The file in `drawingsRef` always has the newest content, and every save writes that
 * one, so an older change can never come after a newer one. There is one timer and one running save: what is drawn
 * during a save waits for the next one, and the workspace counts as saving until nothing waits any more.
 */
export function useDrawingChangeHandler(params: UseDrawingChangeHandlerParams): UseDrawingChangeHandlerReturn {
  const { activeDrawingId } = params;
  const paramsRef = useRef(params);
  paramsRef.current = params;

  const waitingRef = useRef(new Set<string>()); // files with strokes that are not saved yet
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveByRef = useRef<number | null>(null); // the latest time to save what waits now
  const lastSaveAtRef = useRef(0);
  const runningRef = useRef<Promise<boolean> | null>(null);

  const stopTimer = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  };

  const startTimer = (delay: number) => {
    stopTimer();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      // The reload decides whether the strokes still belong to the file: a restored version replaces them.
      if (paramsRef.current.isRefreshing) startTimer(RELOAD_CHECK);
      else void saveWaiting();
    }, delay);
  };

  const schedule = () => {
    const now = Date.now();
    saveByRef.current ??= Math.max(now + FIRST_SAVE, lastSaveAtRef.current + MAX_INTERVAL);
    startTimer(Math.min(saveByRef.current - now, PAUSE));
  };

  const saveFile = async (uid: string): Promise<boolean> => {
    const newest = () => paramsRef.current.drawingsRef.current.find(isDrawing(uid));
    const drawing = newest();
    if (drawing && !paramsRef.current.isDrawingSaved(uid)) {
      if (!await paramsRef.current.saveDrawing(drawing)) return false;
      const { lastSaveCallRef, triggerDebouncedSync, broadcastMessage } = paramsRef.current;
      lastSaveCallRef.current = Date.now();
      triggerDebouncedSync();
      broadcastMessage(BroadcastMessageType.DRAFT_UPDATED, DraftType.DRAWINGS, uid);
      // A reload in progress may still replace what was just written, so look again when it is done.
      if (paramsRef.current.isRefreshing) return true;
    }
    if (newest()?.data === drawing?.data) waitingRef.current.delete(uid);
    return true;
  };

  const saveWaitingFiles = async (): Promise<boolean> => {
    lastSaveAtRef.current = Date.now();
    saveByRef.current = null;
    let isSaved = true;
    for (const uid of [...waitingRef.current]) {
      isSaved = await saveFile(uid).catch(() => false) && isSaved;
    }
    return isSaved;
  };

  const saveWaiting = (): Promise<boolean> => {
    stopTimer();
    return runningRef.current ??= saveWaitingFiles().then(isSaved => {
      runningRef.current = null;
      if (waitingRef.current.size === 0) paramsRef.current.setIsLocalSaving(false);
      else if (!timerRef.current) schedule();
      return isSaved;
    });
  };

  const handleDrawingChange = useCallback((data: string) => {
    if (!activeDrawingId) return;
    const uid = String(activeDrawingId);
    const { drawingsRef, setDrawings, setIsLocalSaving } = paramsRef.current;
    const drawing = drawingsRef.current.find(isDrawing(uid));
    // No content yet means the file is still loading: its blank canvas is not a change.
    if (!drawing || drawing.data === undefined || drawing.data === data) return;

    setDrawings(prev => prev.map(d => isDrawing(uid)(d) ? { ...d, data } : d));
    waitingRef.current.add(uid);
    setIsLocalSaving(true);
    schedule();
  }, [activeDrawingId]);

  const saveDrawingNow = useCallback(async () => {
    while (waitingRef.current.size > 0) {
      if (!await saveWaiting()) return false;
      if (paramsRef.current.isRefreshing) break;
    }
    if (waitingRef.current.size === 0) paramsRef.current.setIsLocalSaving(false);
    return true;
  }, []);

  return { handleDrawingChange, saveDrawingNow };
}
