import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { localPersistence } from '../lib/localPersistence';
import { apiFetch } from '../lib/api';
import { documentVersion, type ShownDocuments } from '../lib/shown-documents';
import { DraftType } from '../types';

const RESUME_CHECK_DELAY = 60_000;
const RESUME_CHECK_THROTTLE = 120_000;

export interface UseFocusSyncParams {
  isOnline: boolean;
  isAuthenticated: boolean | null;
  isPublicView: boolean;
  isRefreshing: boolean;
  isSyncing: boolean;
  isLocalSaving: boolean;
  view: string;
  activeDiagramId: number | string | null;
  activeNoteUid: string | null;
  activeDrawingId: string | null;
  activeFlowchartId: number | string | null;
  selectNote: (...args: any[]) => any;
  selectDrawing: (...args: any[]) => any;
  selectFlowchart: (...args: any[]) => any;
  notes: any[];
  drawings: any[];
  flowcharts: any[];
  setIsRefreshing: (v: boolean) => void;
  getContentVersion: () => number;
  /** Loads the open file's latest version in place; `unwanted` drops the answer. */
  refreshActiveDocument: (unwanted?: () => boolean) => Promise<void>;
  shownDocuments: ShownDocuments;
  /** Shared ref for timing last save — set by auto-save hooks */
  lastSaveCallRef: React.MutableRefObject<number>;
}

function readUpdatedAt(item: any): number {
  const value = item?.updated_at ?? item?.updatedAt;
  if (typeof value === 'number') return value;
  const timestamp = new Date(value || 0).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function isEditingControlFocused(): boolean {
  const active = document.activeElement;
  return !!active?.closest('input, textarea, [contenteditable="true"], .cm-editor');
}

/**
 * Refreshes only after a meaningful absence from the app.
 *
 * ERD first reads the server's version and compares it with the one on the canvas; only a newer one reloads it, so
 * Undo survives when nobody else saved (BUG-185). Other document types retain their existing draft-staleness check,
 * but never reload while a local save is active.
 */
export function useFocusSync(params: UseFocusSyncParams) {
  const {
    isOnline,
    isAuthenticated,
    isPublicView,
    isRefreshing,
    isSyncing,
    isLocalSaving,
    view,
    activeDiagramId,
    activeNoteUid,
    activeDrawingId,
    activeFlowchartId,
    selectNote,
    selectDrawing,
    selectFlowchart,
    notes,
    drawings,
    flowcharts,
    setIsRefreshing,
    getContentVersion,
    lastSaveCallRef,
    refreshActiveDocument,
    shownDocuments,
  } = params;
  const latest = useRef(params);
  latest.current = params;

  const lastFocusFetchRef = useRef(0);
  const lastInactiveAtRef = useRef(Date.now());
  const focusSyncRunningRef = useRef(false);

  useEffect(() => {
    const markInactive = () => {
      lastInactiveAtRef.current = Date.now();
    };

    const handleResume = async () => {
      const now = Date.now();
      if (document.visibilityState === 'hidden') return;
      if (now - lastInactiveAtRef.current < RESUME_CHECK_DELAY) return;
      if (!isOnline || !isAuthenticated || isPublicView || isRefreshing || isSyncing || isLocalSaving) return;
      if (focusSyncRunningRef.current || now - lastFocusFetchRef.current < RESUME_CHECK_THROTTLE) return;
      if (now - lastSaveCallRef.current < 10_000 || isEditingControlFocused()) return;

      lastFocusFetchRef.current = now;
      lastInactiveAtRef.current = now;
      focusSyncRunningRef.current = true;
      let didRefresh = false;
      const beginRefresh = () => {
        didRefresh = true;
        setIsRefreshing(true);
      };

      try {
        if (view === 'erd' && activeDiagramId) {
          if (await localPersistence.hasPendingSync(DraftType.ERD, activeDiagramId)) return;

          const lastSave = lastSaveCallRef.current;
          // An edit made while the answers are on their way is kept; the server refuses it if it is based on an older version.
          const isStale = () => latest.current.isLocalSaving || lastSaveCallRef.current !== lastSave
            || String(latest.current.activeDiagramId) !== String(activeDiagramId);
          const response = await apiFetch(`/api/diagrams/${activeDiagramId}`);
          if (!response.ok) return;
          const remote = documentVersion(await response.json());
          const shown = await shownDocuments.version(DraftType.ERD, activeDiagramId);
          if (remote === null || (shown !== null && remote <= shown)) return;
          if (isStale() || await localPersistence.hasPendingSync(DraftType.ERD, activeDiagramId)) return;
          await refreshActiveDocument(isStale);
          // The offer to load that version (`offerLatestVersion`) has nothing left to do.
          if ((await shownDocuments.version(DraftType.ERD, activeDiagramId) ?? -1) >= remote) toast.dismiss(`conflict:erd:${activeDiagramId}`);
        } else if (view === 'notes' && activeNoteUid) {
          const draft = await localPersistence.getDraft(DraftType.NOTES, activeNoteUid);
          const cloudItem = notes.find(n => String(n.uid) === String(activeNoteUid));
          const isStale = cloudItem && draft && !draft.sync_pending && readUpdatedAt(cloudItem) > draft.updated_at;
          if (isStale) {
            beginRefresh();
            await shownDocuments.dropUploaded(DraftType.NOTES, activeNoteUid, draft);
            await selectNote(activeNoteUid, { silent: true, contentVersionAtStart: getContentVersion() });
          }
        } else if (view === 'drawings' && activeDrawingId) {
          const draft = await localPersistence.getDraft(DraftType.DRAWINGS, activeDrawingId);
          const cloudItem = drawings.find(d => String(d.id) === String(activeDrawingId) || (d.uid && String(d.uid) === String(activeDrawingId)));
          const isStale = cloudItem && draft && !draft.sync_pending && readUpdatedAt(cloudItem) > draft.updated_at;
          if (isStale) {
            beginRefresh();
            await shownDocuments.dropUploaded(DraftType.DRAWINGS, activeDrawingId, draft);
            await selectDrawing(activeDrawingId, { silent: true });
          }
        } else if (view === 'flowchart' && activeFlowchartId) {
          const draft = await localPersistence.getDraft(DraftType.FLOWCHART, activeFlowchartId);
          const cloudItem = flowcharts.find(f => String(f.id) === String(activeFlowchartId) || (f.uid && String(f.uid) === String(activeFlowchartId)));
          const isStale = cloudItem && draft && !draft.sync_pending && readUpdatedAt(cloudItem) > draft.updated_at;
          if (isStale) {
            beginRefresh();
            await shownDocuments.dropUploaded(DraftType.FLOWCHART, activeFlowchartId, draft);
            await selectFlowchart(String(activeFlowchartId), { silent: true });
          }
        }
      } catch (err) {
        console.warn('Background refresh on focus failed:', err);
      } finally {
        if (didRefresh) setIsRefreshing(false);
        focusSyncRunningRef.current = false;
      }
    };

    window.addEventListener('blur', markInactive);
    window.addEventListener('focus', handleResume);
    document.addEventListener('visibilitychange', handleResume);
    return () => {
      window.removeEventListener('blur', markInactive);
      window.removeEventListener('focus', handleResume);
      document.removeEventListener('visibilitychange', handleResume);
    };
  }, [
    isOnline, isAuthenticated, isPublicView, isRefreshing, isSyncing, isLocalSaving,
    view, activeDiagramId, activeNoteUid, activeDrawingId, activeFlowchartId,
    selectNote, selectDrawing, selectFlowchart, notes, drawings, flowcharts,
    setIsRefreshing, getContentVersion, lastSaveCallRef, refreshActiveDocument, shownDocuments,
  ]);
}
