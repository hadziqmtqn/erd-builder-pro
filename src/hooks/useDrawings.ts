import { useState, useCallback, useRef, useEffect, type SetStateAction } from 'react';
import { toast } from 'sonner';
import { Drawing, DraftType } from '../types';
import { localPersistence } from '../lib/localPersistence';
import { ShownDocuments } from '../lib/shown-documents';
import { apiFetch } from '../lib/api';
import { toastCreateError } from '../lib/file-types';
import { reloadedDrawingData } from '../lib/drawing-content';
import { loadFile, type FileLoadFailure } from '../lib/file-load';

const matchesDrawingId = (drawing: Drawing, uid: string | number) =>
  String(drawing.id) === String(uid) || String(drawing.uid) === String(uid);

const drawingKey = (drawing: Drawing) => String(drawing.uid ?? drawing.id);

const mergeDrawingRecord = (existing: Drawing | undefined, incoming: Drawing) => existing
  ? { ...existing, ...incoming, data: incoming.data !== undefined ? incoming.data : existing.data }
  : incoming;

export function mergeSavedDrawingState(drawings: Drawing[], incoming: Drawing) {
  const uid = incoming.uid ?? incoming.id;
  return drawings.some(drawing => matchesDrawingId(drawing, uid))
    ? drawings.map(drawing => matchesDrawingId(drawing, uid) ? mergeDrawingRecord(drawing, incoming) : drawing)
    : [incoming, ...drawings];
}

export function useDrawings(isGuest: boolean = false, shownDocuments?: ShownDocuments) {
  const shown = useRef(shownDocuments ?? new ShownDocuments()).current;
  const [drawings, setDrawingsState] = useState<Drawing[]>([]);
  const [activeDrawingUid, setActiveDrawingUid] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isItemLoading, setIsItemLoading] = useState(false);
  const [drawingLoadFailure, setDrawingLoadFailure] = useState<FileLoadFailure | null>(null);
  const lastOpenRef = useRef(0);

  const [drawingsTotal, setDrawingsTotal] = useState(0);
  const [hasMoreDrawings, setHasMoreFiles] = useState(false);
  // The newest list, also before the next render: a save right after a stroke must include that stroke (BUG-184).
  const drawingsRef = useRef<Drawing[]>(drawings);
  const setDrawings = useCallback((next: SetStateAction<Drawing[]>) => {
    drawingsRef.current = typeof next === 'function' ? next(drawingsRef.current) : next;
    setDrawingsState(drawingsRef.current);
  }, []);
  // The content of each opened file as it was last loaded or completely written.
  const storedDataRef = useRef(new Map<string, string>());
  const activeDrawingUidRef = useRef(activeDrawingUid);

  const isGuestRef = useRef(isGuest);
  useEffect(() => { isGuestRef.current = isGuest; }, [isGuest]);
  const isGuestCheck = (): boolean =>
    isGuestRef.current || sessionStorage.getItem('auth_mode') === 'guest';

  // Keep refs in sync
  activeDrawingUidRef.current = activeDrawingUid;

  const normalizeDrawingData = (raw: any) => {
    if (raw === null || raw === undefined || raw === '') return '';
    if (typeof raw === 'string') return raw;
    try {
      return JSON.stringify(raw);
    } catch {
      return '';
    }
  };

  const findDrawing = (uid: string | number) => drawingsRef.current.find(d => matchesDrawingId(d, uid));
  const storedDataOf = (uid: string | number) => {
    const drawing = findDrawing(uid);
    return drawing && storedDataRef.current.get(drawingKey(drawing));
  };

  /** False while the open file has strokes that are not written yet. A file that is not loaded has nothing to save. */
  const isDrawingSaved = useCallback((uid: string | number) => {
    const data = findDrawing(uid)?.data;
    return data === undefined || data === storedDataOf(uid);
  }, []);

  const fetchDrawings = useCallback(async (
    isLoadMore = false,
    projectId: number | null | string = 'all',
    searchQuery = '',
    isPublic: boolean | null = null,
    limit = 10,
    page?: number,
    options?: { silent?: boolean }
  ) => {
    if (isGuestCheck()) {
      const localDrawings = await localPersistence.getAllResources('drawings');
      let filtered = localDrawings.filter(d => !d.is_deleted);
      if (projectId !== 'all') {
        filtered = filtered.filter(d => d.project_id === projectId);
      }
      if (searchQuery) {
        filtered = filtered.filter(d => d.title.toLowerCase().includes(searchQuery.toLowerCase()));
      }
      const pageSize = limit;
      const pageNum = page !== undefined ? page : 1;
      const startIdx = (pageNum - 1) * pageSize;
      const paged = filtered.slice(startIdx, startIdx + pageSize);

      // The stored copy of the open file may be older than its canvas.
      setDrawings(paged.map(d => storedDataOf(drawingKey(d)) === undefined || isDrawingSaved(drawingKey(d))
        ? d : { ...d, data: findDrawing(drawingKey(d))!.data }));
      setDrawingsTotal(filtered.length);
      setHasMoreFiles(false);
      setIsLoading(false);
      return;
    }

    if (!options?.silent) setIsLoading(true);
    try {
      const offset = page !== undefined ? (page - 1) * limit : (isLoadMore ? drawingsRef.current.length : 0);
      const projIdParam = (projectId === null || projectId === 'null' || projectId === 'none') ? 'null' : projectId;
      const qParam = searchQuery ? `&q=${encodeURIComponent(searchQuery)}` : '';
      const publicParam = isPublic !== null ? `&is_public=${isPublic}` : '';
      const res = await apiFetch(`/api/drawings?limit=${limit}&offset=${offset}&project_id=${projIdParam}${qParam}${publicParam}`);
      if (res.ok) {
        const json = await res.json();
        const data = json.data !== undefined ? json.data : json;
        const total = json.total !== undefined ? json.total : (Array.isArray(data) ? data.length : 0);

        const drawingsListData = Array.isArray(data) ? data : [];
        setDrawings(prev => {
          const mergedList = drawingsListData.map((incoming: Drawing) => {
            const existing = prev.find(item => matchesDrawingId(item, incoming.uid ?? incoming.id));
            return mergeDrawingRecord(existing, incoming);
          });

          if (isLoadMore) {
            const existingIds = new Set(mergedList.map(item => String(item.uid ?? item.id)));
            const preservedPrev = prev.filter(item => !existingIds.has(String(item.uid ?? item.id)));
            return [...preservedPrev, ...mergedList];
          }

          const activeId = activeDrawingUidRef.current;
          if (activeId && !mergedList.some(d => String(d.id) === String(activeId) || (d.uid && String(d.uid) === String(activeId)))) {
            const existing = prev.find(d => String(d.id) === String(activeId) || (d.uid && String(d.uid) === String(activeId)));
            if (existing) return [...mergedList, existing];
          }
          return mergedList;
        });
        setDrawingsTotal(total);
        setHasMoreFiles((drawingsListData.length + offset) < total);
      }
    } catch (err) {
      console.error('Error fetching drawings:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const createDrawing = async (title: string, projectId?: number | string | null, data?: string) => {
    const effectiveProjectId = (projectId === 'none' || projectId === 'uncategorized') ? null : projectId;

    if (isGuestCheck()) {
      const newDrawing = {
        id: Math.random().toString(36).substring(2, 9),
        title,
        data: data || '',
        project_id: effectiveProjectId || null,
        is_deleted: false,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        type: 'drawings',
      } as Drawing & { type: string };
      await localPersistence.saveResource(newDrawing);
      setDrawings(prev => [newDrawing, ...prev]);
      toast.success('Drawing created locally');
      return newDrawing;
    }

    try {
      const drawingUid = crypto.randomUUID();
      const res = await apiFetch('/api/drawings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, project_id: effectiveProjectId, data: data || "", uid: drawingUid }),
      });
      if (res.ok) {
        const newDrawing = await res.json();
        if (!newDrawing.uid) {
          newDrawing.uid = drawingUid;
        }
        shown.showServer(DraftType.DRAWINGS, newDrawing.uid, newDrawing);
        setDrawings(prev => [newDrawing, ...prev]);
        toast.success('Drawing created successfully');
        return newDrawing;
      }
      // Quota refusals (file or storage limits) carry a message the user can act on (CLD-010).
      const error = await res.json().catch(() => null);
      toastCreateError(error, 'Failed to create drawing');
    } catch (err) {}
    return null;
  };

  const duplicateDrawing = async (uid: string, newTitle: string) => {
    const sourceDrawing = drawingsRef.current.find(d => matchesDrawingId(d, uid));
    if (!sourceDrawing) {
      toast.error('Source drawing not found');
      return null;
    }

    let data = sourceDrawing.data;
    const draft = await localPersistence.getDraft(DraftType.DRAWINGS, uid);
    if (draft) {
      try {
        const parsed = JSON.parse(draft.data);
        if (parsed.data) data = parsed.data;
      } catch (e) {}
    }

    return await createDrawing(newTitle, sourceDrawing.project_id, data);
  };

  const updateDrawing = async (uid: string, title: string, options?: { silent?: boolean }) => {
    if (isGuestCheck()) {
      const drawing = await localPersistence.getResource(uid);
      if (drawing) {
        drawing.title = title;
        drawing.updated_at = new Date().toISOString();
        await localPersistence.saveResource(drawing);
        setDrawings(prev => prev.map(d => matchesDrawingId(d, uid) ? { ...d, title } : d));
        if (!options?.silent) toast.success('Drawing renamed locally');
      }
      return;
    }

    try {
      const res = await apiFetch(`/api/drawings/${uid}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      });
      if (res.ok) {
        setDrawings(prev => prev.map(d => matchesDrawingId(d, uid) ? { ...d, title } : d));
        if (!options?.silent) toast.success('Drawing renamed successfully');
      }
    } catch (err) {}
  };

  const deleteDrawing = async (uid: string) => {
    if (isGuestCheck()) {
      let drawing = await localPersistence.getResource(uid);
      // Fallback: MoveToTrashAlert passes uid (UUID), but IndexedDB key is id
      if (!drawing) {
        const all = await localPersistence.getAllResources('drawings');
        drawing = all.find((d: any) => matchesDrawingId(d, uid)) || null;
      }
      if (drawing) {
        drawing.is_deleted = true;
        drawing.deleted_at = new Date().toISOString();
        await localPersistence.saveResource(drawing);
        setDrawings(prev => prev.filter(d => !matchesDrawingId(d, uid)));
        setDrawingsTotal(prev => Math.max(0, prev - 1));
        if (activeDrawingUid === uid) setActiveDrawingUid(null);
        toast.success('Drawing moved to local trash');
      }
      return !!drawing;
    }

    try {
      const drawing = drawingsRef.current.find(d => matchesDrawingId(d, uid));
      const identifier = drawing?.uid || uid;
      const res = await apiFetch(`/api/drawings/${identifier}`, { method: 'DELETE' });
      if (res.ok) {
        setDrawings(prev => prev.filter(d => !matchesDrawingId(d, uid)));
        setDrawingsTotal(prev => Math.max(0, prev - 1));
        if (activeDrawingUid === uid) setActiveDrawingUid(null);
        toast.success('Drawing moved to trash');
        return true;
      }
    } catch (err) {}
  };

  const moveDrawingToProject = async (uid: string, projectId: number | string | null, options?: { silent?: boolean }) => {
    if (isGuestCheck()) {
      let drawing = await localPersistence.getResource(uid);
      if (!drawing) {
        const all = await localPersistence.getAllResources('drawings');
        drawing = all.find((d: any) => matchesDrawingId(d, uid)) || null;
      }
      if (drawing) {
        drawing.project_id = projectId;
        await localPersistence.saveResource(drawing);
        setDrawings(prev => prev.map(d => matchesDrawingId(d, uid) ? { ...d, project_id: projectId, projects: undefined } : d));
        if (!options?.silent) toast.success('Drawing moved to project locally');
      }
      return true;
    }

    try {
      const res = await apiFetch(`/api/drawings/${uid}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project_id: projectId }),
      });
      if (res.ok) {
        setDrawings(prev => prev.map(d => matchesDrawingId(d, uid) ? { ...d, project_id: projectId, projects: undefined } : d));
        if (!options?.silent) toast.success('Drawing moved to project');
        return true;
      }
    } catch (err) {}
    return false;
  };

  const saveDrawing = useCallback(async (drawing: Drawing) => {
    const drawingId = drawingKey(drawing);
    if (!drawingId) return false;
    // Still loading: writing now would empty the file.
    if (drawing.data === undefined) return true;
    
    try {
      const isSyncPending = !isGuestCheck();
      // We need to save as JSON because useSyncService expects a JSON string with {title, data, project_id}
      const payload = {
        title: drawing.title,
        data: drawing.data || '',
        project_id: drawing.project_id || null
      };
      const dataToSave = JSON.stringify(payload);
      setDrawings(current => mergeSavedDrawingState(current, drawing));
      
      if (isGuestCheck()) {
        const localDrawing = await localPersistence.getResource(drawingId);
        if (localDrawing) {
          localDrawing.data = drawing.data;
          localDrawing.updated_at = new Date().toISOString();
          await localPersistence.saveResource(localDrawing);
        }
      }

      await shown.save(DraftType.DRAWINGS, drawingId, dataToSave, isSyncPending);
      storedDataRef.current.set(drawingId, payload.data);
      return true;
    } catch (err) {
      console.error('Error in local saveDrawing:', err);
      return false;
    }
  }, []);

  const restoreDrawing = async (uid: string) => {
    if (isGuestCheck()) {
      let drawing = await localPersistence.getResource(uid);
      if (!drawing) {
        const all = await localPersistence.getAllResources('drawings');
        drawing = all.find((d: any) => matchesDrawingId(d, uid)) || null;
      }
      if (drawing) {
        drawing.is_deleted = false;
        drawing.deleted_at = undefined;
        await localPersistence.saveResource(drawing);
        setDrawings(prev => prev.map(d => matchesDrawingId(d, uid) ? { ...d, is_deleted: false } : d));
        toast.success('Drawing restored locally');
      }
      return;
    }

    try {
      const drawing = drawingsRef.current.find(d => matchesDrawingId(d, uid));
      const identifier = drawing?.uid || uid;
      const res = await apiFetch(`/api/drawings/${identifier}/restore`, { method: 'POST' });
      if (res.ok) {
        setDrawings(prev => prev.map(d => matchesDrawingId(d, uid) ? { ...d, is_deleted: false } : d));
        toast.success('Drawing restored successfully');
      }
    } catch (err) {}
  };

  const deleteDrawingPermanent = async (uid: string) => {
    if (isGuestCheck()) {
      let drawing = await localPersistence.getResource(uid);
      if (!drawing) {
        const all = await localPersistence.getAllResources('drawings');
        drawing = all.find((d: any) => matchesDrawingId(d, uid)) || null;
      }
      const resourceId = drawing ? drawing.id : uid;
      await localPersistence.deleteResource(resourceId);
      await localPersistence.clearDraft(DraftType.DRAWINGS, resourceId);
      setDrawings(prev => prev.filter(d => !matchesDrawingId(d, uid)));
      toast.success('Drawing permanently deleted from local');
      return;
    }

    try {
      const drawing = drawingsRef.current.find(d => matchesDrawingId(d, uid));
      const identifier = drawing?.uid || uid;
      const res = await apiFetch(`/api/drawings/${identifier}/permanent`, { method: 'DELETE' });
      if (res.ok) {
        setDrawings(prev => prev.filter(d => !matchesDrawingId(d, uid)));
        toast.success('Drawing permanently deleted');
      }
    } catch (err) {}
  };

  /**
   * Opens a file, or with `silent` reloads the open one. A reload keeps strokes that are newer than what it brings;
   * `keepUnsaved` keeps them even when the file was replaced, because another tab only saved it earlier than this one will.
   */
  const selectDrawing = async (uid: string, options?: { silent?: boolean; keepUnsaved?: boolean; isStale?: () => boolean }) => {
    const storedAtStart = storedDataOf(uid);
    const open = options?.silent ? lastOpenRef.current : ++lastOpenRef.current;
    /** The content to show for what was loaded. */
    const receiveData = (key: string, loaded: string): string => {
      if (!options?.silent) {
        storedDataRef.current.set(key, loaded);
        return loaded;
      }
      const current = findDrawing(uid)?.data;
      if (current !== undefined && options.keepUnsaved && !isDrawingSaved(uid)) return current;
      const stored = storedDataOf(uid);
      const data = reloadedDrawingData(current, loaded, [storedAtStart, stored]);
      // A save that ended during the reload left older content in storage, so what replaced it still has to be written.
      if (data === loaded && stored === storedAtStart) storedDataRef.current.set(key, data);
      return data;
    };
    if (!options?.silent) setIsItemLoading(true);
    try {
      if (isGuestCheck()) {
        const localData = await localPersistence.getResource(uid);
        if (!localData || localData.is_deleted) return;
        const data = receiveData(drawingKey(localData), normalizeDrawingData(localData.data));
        setDrawings(prev => {
          const exists = prev.some(existing => matchesDrawingId(existing, uid));
          const merged = { ...localData, data };
          return exists
            ? prev.map(existing => matchesDrawingId(existing, uid) ? { ...existing, ...merged } : existing)
            : [...prev, merged];
        });
        setActiveDrawingUid(localData.uid ?? uid);
      } else {
        const localDraft = await localPersistence.getDraft(DraftType.DRAWINGS, uid);
        const draftPayload = localDraft?.data ? (() => {
          try {
            const parsed = JSON.parse(localDraft.data);
            return parsed && typeof parsed === 'object' ? parsed : null;
          } catch {
            return null;
          }
        })() : null;
        const draftData = normalizeDrawingData(draftPayload?.data);
        const draftShouldWin = !!localDraft?.sync_pending && !!draftData;

        const { file: serverDrawing, failure, isUnreachable } = await loadFile<Drawing>('drawings', uid);
        if (options?.isStale?.()) return;

        // Without a connection, the copy this browser saved last still opens; a reload keeps what is on the canvas.
        const useCopy = draftShouldWin || (!!isUnreachable && !options?.silent && !!draftData);
        const loadedData = useCopy ? draftData : serverDrawing ? normalizeDrawingData(serverDrawing.data) : null;
        if (loadedData === null) {
          if (options?.silent || open !== lastOpenRef.current) return;
          // The page can open a file twice at once; the other answer already shows it.
          if (activeDrawingUidRef.current === uid && findDrawing(uid)?.data !== undefined) return;
          // No file is open now, so there is no canvas and nothing to save (BUG-202).
          setDrawingLoadFailure({ uid, reason: failure ?? 'failed' });
          setActiveDrawingUid(null);
          return;
        }

        const shownId = String(serverDrawing?.uid ?? uid);
        const effectiveData = receiveData(shownId, loadedData);
        // Strokes that stay on the canvas were drawn on the version it showed before, not on this one.
        if (effectiveData === loadedData) {
          if (localDraft && useCopy) shown.showDraft(DraftType.DRAWINGS, shownId, localDraft);
          else if (serverDrawing) shown.showServer(DraftType.DRAWINGS, shownId, serverDrawing);
        }
        setDrawings(prev => {
          const exists = prev.some(existing => matchesDrawingId(existing, uid));
          const mergedDrawing = draftShouldWin && draftPayload
            ? {
                ...(serverDrawing || { uid, id: uid }),
                ...draftPayload,
                uid: (serverDrawing?.uid ?? uid),
                id: (serverDrawing?.id ?? uid),
                data: effectiveData,
              }
            : {
                ...(serverDrawing || { uid, id: uid }),
                data: effectiveData,
              };
          if (exists) {
            return prev.map(existing => matchesDrawingId(existing, uid)
              ? { ...existing, ...mergedDrawing }
              : existing
            );
          }
          // Drawing not yet in state — use server response if available, else minimal entry
          return [{ ...mergedDrawing } as Drawing, ...prev];
        });
        setDrawingLoadFailure(null);
        setActiveDrawingUid(shownId);
      }
    } finally {
      setIsItemLoading(false);
    }
  };

  return {
    drawings,
    drawingsRef,
    setDrawings,
    isDrawingSaved,
    activeDrawingUid,
    setActiveDrawingUid,
    fetchDrawings,
    createDrawing,
    updateDrawing,
    deleteDrawing,
    moveDrawingToProject,
    saveDrawing,
    restoreDrawing,
    deleteDrawingPermanent,
    hasMoreDrawings,
    drawingsTotal,
    duplicateDrawing,
    selectDrawing,
    isLoading,
    isItemLoading,
    drawingLoadFailure,
  };
}
