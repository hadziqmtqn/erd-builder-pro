import { useState, useCallback, useRef, useEffect } from 'react';
import { toast } from 'sonner';
import { Note, DraftType } from '../types';
import { localPersistence } from '../lib/localPersistence';
import { ShownDocuments } from '../lib/shown-documents';
import { findGuestFile } from '../lib/guest-files';
import { saveTitleCache, saveContentCache } from '../utils/titleCache';
import { apiFetch } from '../lib/api';
import { toastCreateError } from '../lib/file-types';

export function useNotes(isGuest: boolean = false, shownDocuments?: ShownDocuments) {
  const shown = useRef(shownDocuments ?? new ShownDocuments()).current;
  const [notes, setNotes] = useState<Note[]>([]);
  const [activeNoteUid, setActiveNoteUid] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isItemLoading, setIsItemLoading] = useState(false);

  const [notesTotal, setNotesTotal] = useState(0);
  const [hasMoreNotes, setHasMoreNotes] = useState(false);
  const notesRef = useRef<Note[]>(notes);
  // Ref to activeNoteUid — used inside fetchNotes setter to preserve the active
  // note when the page data arrives without it (race condition with selectNote)
  const activeNoteUidRef = useRef(activeNoteUid);
  // Content edit version — bumped on every user edit, checked by selectNote to
  // prevent API/IndexedDB response from overwriting user's in-flight edits
  const contentVersionRef = useRef(0);
  // Guard: prevent duplicate concurrent loads for the same note UID (matching ERD's loadingIdRef pattern)
  const loadingNoteUidRef = useRef<string | null>(null);
  const isGuestRef = useRef(isGuest);
  useEffect(() => { isGuestRef.current = isGuest; }, [isGuest]);
  const isGuestCheck = (): boolean =>
    isGuestRef.current || sessionStorage.getItem('auth_mode') === 'guest';

  const bumpContentVersion = useCallback(() => { contentVersionRef.current++; return contentVersionRef.current; }, []);
  const getContentVersion = useCallback(() => contentVersionRef.current, []);

  // Keep refs in sync
  notesRef.current = notes;
  activeNoteUidRef.current = activeNoteUid;

  const fetchNotes = useCallback(async (isLoadMore = false, projectId: number | null | string = 'all', searchQuery = '', isPublic: boolean | null = null, limit = 10, page?: number, options?: { silent?: boolean }) => {
    if (isGuestCheck()) {
      const [localNotes, localProjects] = await Promise.all([
        localPersistence.getAllResources('notes'),
        localPersistence.getAllResources('project'),
      ]);
      const projectMap = new Map(
        localProjects
          .filter(p => !p.is_deleted)
          .map((p: any) => [String(p.id), { uid: p.uid || String(p.id), name: p.name }])
      );
      let filtered = localNotes.filter(n => !n.is_deleted);
      if (projectId !== 'all') {
        filtered = filtered.filter(n => String(n.project_id) === String(projectId));
      }
      if (searchQuery) {
        filtered = filtered.filter(n => n.title.toLowerCase().includes(searchQuery.toLowerCase()));
      }
      const enriched = filtered.map((n: any) => ({
        ...n,
        projects: n.projects || projectMap.get(String(n.project_id)) || null,
      }));

      // Sort: newest first by created_at
      enriched.sort((a: any, b: any) => {
        const da = a.created_at ? new Date(a.created_at).getTime() : 0;
        const db = b.created_at ? new Date(b.created_at).getTime() : 0;
        return db - da;
      });

      // Paginate
      const pageSize = limit;
      const pageNum = page !== undefined ? page : 1;
      const startIdx = (pageNum - 1) * pageSize;
      const paged = enriched.slice(startIdx, startIdx + pageSize);

      // Preserve content for notes that were already loaded in detail view
      // (prevents fetchNotes list response from overwriting selectNote's content)
      const merged = paged.map((n: any) => {
        const existing = notesRef.current.find(e => String(e.uid ?? e.id) === String(n.uid ?? n.id));
        if (existing && existing.content != null) {
          return { ...n, content: existing.content };
        }
        return n;
      });
      setNotes(merged);
      setNotesTotal(enriched.length);
      setHasMoreNotes(false);
      setIsLoading(false);
      return;
    }

    if (!options?.silent) setIsLoading(true);
    try {
      const offset = page !== undefined ? (page - 1) * limit : (isLoadMore ? notesRef.current.length : 0);
      const projIdParam = (projectId === null || projectId === 'null' || projectId === 'none') ? 'null' : projectId;
      const qParam = searchQuery ? `&q=${encodeURIComponent(searchQuery)}` : '';
      const publicParam = isPublic !== null ? `&is_public=${isPublic}` : '';
      const res = await apiFetch(`/api/notes?limit=${limit}&offset=${offset}&project_id=${projIdParam}${qParam}${publicParam}`);
      if (res.ok) {
        const json = await res.json();
        const data = json.data !== undefined ? json.data : (Array.isArray(json) ? json : []);
        const total = json.total !== undefined ? json.total : (Array.isArray(data) ? data.length : 0);
        
        const notesListData = Array.isArray(data) ? data : [];
        if (isLoadMore) {
          setNotes(prev => [...prev, ...notesListData]);
        } else {
          setNotes(prev => {
            const activeUid = activeNoteUidRef.current;
            // Preserve content for notes already loaded in detail view (selectNote)
            // even when the note IS in the list response (which lacks the content field).
            const merged = notesListData.map((n: any) => {
              const existing = prev.find(e => String(e.uid ?? e.id) === String(n.uid ?? n.id));
              if (existing && existing.content != null) {
                return { ...n, content: existing.content };
              }
              return n;
            });
            // Also preserve the active note if it's missing from the list entirely
            if (activeUid && !merged.some(n => n.uid === activeUid)) {
              const existing = prev.find(n => n.uid === activeUid);
              if (existing) return [...merged, existing];
            }
            return merged;
          });
        }
        setNotesTotal(total);
        setHasMoreNotes((notesListData.length + offset) < total);
      } else {
        const errText = await res.text();
        console.error(`Failed to fetch notes: ${res.status} ${res.statusText}`, errText);
      }
    } catch (err) {
      console.error('Error in fetchNotes:', err);
    } finally {
      setIsLoading(false);
    }
  }, []); 

  const createNote = async (title: string, projectId?: number | string | null, content?: string) => {
    const effectiveProjectId = (projectId === 'none' || projectId === 'uncategorized') ? null : projectId;

    if (isGuestCheck()) {
      const noteUid = crypto.randomUUID();
      const newNote = {
        id: noteUid,
        uid: noteUid,
        title,
        content: content || '',
        project_id: effectiveProjectId || null,
        is_deleted: false,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        type: 'notes',
      } as Note & { type: string };
      await localPersistence.saveResource(newNote);
      setNotes(prev => [newNote, ...prev]);
      toast.success('Note created locally');
      return newNote;
    }

    try {
      const noteUid = crypto.randomUUID();
      const res = await apiFetch('/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, project_id: effectiveProjectId, content: content || "", uid: noteUid }),
      });
      if (res.ok) {
        const newNote = await res.json();
        if (!newNote.uid) {
          newNote.uid = noteUid;
        }
        shown.showServer(DraftType.NOTES, newNote.uid, newNote);
        setNotes(prev => [newNote, ...prev]);
        toast.success('Note created successfully');
        return newNote;
      }
      // Quota refusals (file or storage limits) carry a message the user can act on (CLD-010).
      const error = await res.json().catch(() => null);
      toastCreateError(error, 'Failed to create note');
    } catch (err) {
      console.error('Error creating note:', err);
    }
    return null;
  };

  const duplicateNote = async (uid: string, newTitle: string) => {
    const sourceNote = notesRef.current.find(n => n.uid === uid)
      ?? (isGuestCheck() ? await findGuestFile('notes', uid) : undefined);
    if (!sourceNote) {
      toast.error('Source note not found');
      return null;
    }

    // Load full content if it's not in the list (though usually it is if it's active)
    let content = sourceNote.content;
    
    // If it's the active note, we might have unsaved changes in local draft
    const draft = await localPersistence.getDraft(DraftType.NOTES, uid);
    if (draft) {
      try {
        const parsed = JSON.parse(draft.data);
        if (parsed.content) content = parsed.content;
      } catch (e) {}
    }

    return await createNote(newTitle, sourceNote.project_id, content);
  };

  const updateNote = async (uid: string, title: string, options?: { silent?: boolean }) => {
    if (isGuestCheck()) {
      const note = await findGuestFile('notes', uid);
      if (note) {
        note.title = title;
        note.updated_at = new Date().toISOString();
        await localPersistence.saveResource(note);
        setNotes(prev => prev.map(n => n.uid === uid ? { ...n, title } : n));
        if (!options?.silent) toast.success('Note renamed locally');
      }
      return;
    }

    try {
      const res = await apiFetch(`/api/notes/${uid}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      });
      if (res.ok) {
        setNotes(prev => prev.map(n => n.uid === uid ? { ...n, title } : n));
        if (!options?.silent) toast.success('Note renamed successfully');
      }
    } catch (err) {}
  };

  const deleteNote = async (uid: string) => {
    if (isGuestCheck()) {
      const note = await findGuestFile('notes', uid);
      if (note) {
        note.is_deleted = true;
        note.deleted_at = new Date().toISOString();
        await localPersistence.saveResource(note);
        setNotes(prev => prev.filter(n => n.uid !== uid));
        setNotesTotal(prev => Math.max(0, prev - 1));
        if (activeNoteUid === uid) setActiveNoteUid(null);
        toast.success('Note moved to local trash');
      }
      return;
    }

    try {
      const note = notesRef.current.find(n => String(n.id) === String(uid) || String(n.uid) === String(uid));
      const identifier = note?.uid || uid;
      const res = await apiFetch(`/api/notes/${identifier}`, { method: 'DELETE' });
      if (res.ok) {
        setNotes(prev => prev.filter(n => String(n.id) !== String(uid) && String(n.uid) !== String(uid)));
        setNotesTotal(prev => Math.max(0, prev - 1));
        if (activeNoteUid === uid) setActiveNoteUid(null);
        toast.success('Note moved to trash');
      }
    } catch (err) {}
  };

  const moveNoteToProject = async (uid: string, projectId: number | string | null, options?: { silent?: boolean }) => {
    const effectiveProjectId = (projectId === 'none' || projectId === 'uncategorized') ? null : projectId;

    if (isGuestCheck()) {
      const note = await findGuestFile('notes', uid);
      if (note) {
        note.project_id = effectiveProjectId;
        await localPersistence.saveResource(note);
        setNotes(prev => prev.map(n => n.uid === uid ? { ...n, project_id: effectiveProjectId } : n));
        if (!options?.silent) toast.success('Note moved to project locally');
      }
      return true;
    }

    try {
      const res = await apiFetch(`/api/notes/${uid}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project_id: effectiveProjectId }),
      });
      if (res.ok) {
        setNotes(prev => prev.map(n => n.uid === uid ? { ...n, project_id: effectiveProjectId } : n));
        if (!options?.silent) toast.success('Note moved to project');
        return true;
      }
    } catch (err) {}
    return false;
  };

  const saveNote = useCallback(async (note: Note, options?: { syncPending?: boolean }) => {
    if (!note.id && !note.uid) return false;
    
    try {
      const isSyncPending = options?.syncPending ?? !isGuestCheck();
      const dataToSave = JSON.stringify({ content: note.content, title: note.title, project_id: note.project_id });
      
      if (isGuestCheck()) {
        const localNote = await localPersistence.getResource(note.id || note.uid);
        if (localNote) {
          localNote.content = note.content;
          localNote.updated_at = new Date().toISOString();
          await localPersistence.saveResource(localNote);
        }
      }

      await shown.save(DraftType.NOTES, note.uid || note.id, dataToSave, isSyncPending);

      setNotes(prev => prev.map(n => String(n.uid ?? n.id) === String(note.uid ?? note.id) ? { ...n, content: note.content } : n));
      return true;
    } catch (err) {
      console.error('Error in local saveNote:', err);
      return false;
    }
  }, []);

  const restoreNote = async (uid: string) => {
    if (isGuestCheck()) {
      const note = await localPersistence.getResource(uid);
      if (note) {
        note.is_deleted = false;
        note.deleted_at = undefined;
        await localPersistence.saveResource(note);
        setNotes(prev => prev.map(n => String(n.id) === String(uid) || String(n.uid) === String(uid) ? { ...n, is_deleted: false } : n));
        toast.success('Note restored locally');
      }
      return;
    }

    try {
      const note = notesRef.current.find(n => String(n.id) === String(uid) || String(n.uid) === String(uid));
      const identifier = note?.uid || uid;
      const res = await apiFetch(`/api/notes/${identifier}/restore`, { method: 'POST' });
      if (res.ok) {
        setNotes(prev => prev.map(n => String(n.id) === String(uid) || String(n.uid) === String(uid) ? { ...n, is_deleted: false } : n));
        toast.success('Note restored successfully');
      }
    } catch (err) {}
  };

  const deleteNotePermanent = async (uid: string) => {
    if (isGuestCheck()) {
      const note = await findGuestFile('notes', uid);
      if (note) {
        await localPersistence.deleteResource(note.id);
        await localPersistence.clearDraft(DraftType.NOTES, uid);
        setNotes(prev => prev.filter(n => n.uid !== uid));
        toast.success('Note permanently deleted from local');
      }
      return;
    }

    try {
      const note = notesRef.current.find(n => String(n.id) === String(uid) || String(n.uid) === String(uid));
      const identifier = note?.uid || uid;
      const res = await apiFetch(`/api/notes/${identifier}/permanent`, { method: 'DELETE' });
      if (res.ok) {
        setNotes(prev => prev.filter(n => String(n.id) !== String(uid) && String(n.uid) !== String(uid)));
        toast.success('Note permanently deleted');
      }
    } catch (err) {}
  };

  const selectNote = async (uid: string, options?: {
    silent?: boolean;
    /** If set, selectNote skips applying API/IndexedDB content when version has
     *  changed since the function started — meaning the user edited the note
     *  while the async operations were in-flight. */
    contentVersionAtStart?: number;
    /** Note from sidebar/projects data with content — used as fallback
     *  if not in notesRef.current yet (ref is stale before next render). */
    fallbackNote?: Note;
    /** The answer is dropped when this says another file was opened meanwhile. */
    isStale?: () => boolean;
  }) => {
    // Use notesRef.current OR fallbackNote (direct from caller, no render wait)
    const note = notesRef.current.find(n => n.uid === uid) || options?.fallbackNote;
    if (note?.is_deleted) return;
    
    // Guard: prevent duplicate concurrent loads for the same UID (parallel to ERD's loadingIdRef pattern)
    if (loadingNoteUidRef.current === uid) return;
    loadingNoteUidRef.current = uid;
    
    if (!options?.silent) setIsItemLoading(true);
    try {
      // Step 1: Start API fetch immediately (fire in background, don't block). A guest note is read from IndexedDB.
      const apiPromise = !isGuestCheck() ? (async () => {
        try {
          const res = await apiFetch(`/api/notes/${uid}`);
          if (!res.ok) return null;
          const fullNote = await res.json();
          // Cache for instant display on next page load
          try { saveTitleCache(uid, fullNote.title || 'Untitled', fullNote.projects?.name); } catch {}
          try { saveContentCache(uid, fullNote.title || 'Untitled', fullNote.content || ''); } catch {}
          return fullNote;
        } catch (e) {
          console.error("Failed to load note content:", e);
          return null;
        }
      })() : findGuestFile('notes', uid);

      // Another tab may upload the draft after the server answered; it is then newer than that answer.
      const draftAtStart = await localPersistence.getDraft(DraftType.NOTES, uid);
      const latestDraft = async () => {
        const latest = await localPersistence.getDraft(DraftType.NOTES, uid);
        return draftAtStart?.sync_pending && draftAtStart.updated_at === latest?.updated_at ? draftAtStart : latest;
      };

      // Step 2: Check if we already have content (from notes state or fallbackNote)
      const existingNote = notesRef.current.find(n => n.uid === uid) || options?.fallbackNote;
      const hasContent = existingNote?.content !== undefined && existingNote.content !== null && existingNote.content !== '';

      const versionCheck = () =>
        options?.contentVersionAtStart === undefined ||
        contentVersionRef.current === options?.contentVersionAtStart;

      if (hasContent) {
        // Ensure note is in notes state for future navigations (if injected via fallbackNote)
        if (options?.fallbackNote && !notesRef.current.some(n => n.uid === uid)) {
          notesRef.current = [...notesRef.current, options.fallbackNote];
          setNotes(notesRef.current);
        }

        // Keep isItemLoading true — show "Loading..." spinner during background refresh.
        // Background refresh: apply API content, then check draft
        const fullNote = await apiPromise;
        if (options?.isStale?.()) return;
        if (fullNote && !fullNote.is_deleted && versionCheck()) {
          shown.showServer(DraftType.NOTES, uid, fullNote);
          setNotes(prev => {
            const exists = prev.some(n => n.uid === uid);
            if (exists) return prev.map(n => n.uid === uid ? { ...n, ...fullNote } : n);
            return [...prev, fullNote];
          });
        }

        // Step 3: Check draft AFTER API content (draft wins if sync_pending AND has real content)
        const draft = await latestDraft();
        if (draft && draft.sync_pending && versionCheck()) {
          try {
            const parsed = JSON.parse(draft.data);
            // Only apply draft if it has real content — guard against empty drafts
            // from buggy previous sessions overwriting valid API content.
            if (parsed.content || !fullNote?.content) {
              shown.showDraft(DraftType.NOTES, uid, draft);
              setNotes(prev => {
                const exists = prev.some(n => n.uid === uid);
                if (exists) return prev.map(n => n.uid === uid ? { ...n, content: parsed.content } : n);
                return prev;
              });
              if (!options?.silent) toast.info("Loaded unsynced local note draft");
              try { saveContentCache(uid, note?.title || 'Untitled', parsed.content || ''); } catch {}
            }
          } catch (e) {}
        }
      } else {
        // No cached content — block on API fetch
        const fullNote = await apiPromise;
        if (options?.isStale?.()) return;
        if (fullNote && !fullNote.is_deleted) {
          const shouldApplyServerContent = versionCheck();
          if (shouldApplyServerContent) {
            shown.showServer(DraftType.NOTES, uid, fullNote);
            setNotes(prev => {
              const exists = prev.some(n => n.uid === uid);
              if (exists) return prev.map(n => n.uid === uid ? { ...n, ...fullNote } : n);
              return [...prev, fullNote];
            });
          }
        }
        setIsItemLoading(false);

        // Step 3: Check draft (same guard — don't overwrite API content with empty draft)
        const draft = await latestDraft();
        if (draft && draft.sync_pending && versionCheck()) {
          try {
            const parsed = JSON.parse(draft.data);
            if (parsed.content || !fullNote?.content) {
              shown.showDraft(DraftType.NOTES, uid, draft);
              setNotes(prev => {
                const exists = prev.some(n => n.uid === uid);
                if (exists) return prev.map(n => n.uid === uid ? { ...n, content: parsed.content } : n);
                return prev;
              });
              if (!options?.silent) toast.info("Loaded unsynced local note draft");
              try { saveContentCache(uid, note?.title || 'Untitled', parsed.content || ''); } catch {}
            }
          } catch (e) {}
        }
      }

      setActiveNoteUid(uid);
    } finally {
      setIsItemLoading(false);
      loadingNoteUidRef.current = null;
    }
  };

  return {
    notes,
    setNotes,
    activeNoteUid,
    setActiveNoteUid,
    bumpContentVersion,
    getContentVersion,
    fetchNotes,
    createNote,
    updateNote,
    deleteNote,
    moveNoteToProject,
    saveNote,
    restoreNote,
    deleteNotePermanent,
    hasMoreNotes,
    notesTotal,
    isLoading,
    isItemLoading,
    selectNote,
    duplicateNote
  };
}
