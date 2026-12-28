import { useCallback, useRef } from 'react';
import { Note, DraftType } from '../types';
import { BroadcastMessageType } from './useBroadcastChannel';
import { saveContentCache } from '../utils/titleCache';
import { HELD_EDIT_RETRY_MS, type OpenFileEdits } from '../lib/open-file-edits';

// ──────────────────────────────────────────
// Props
// ──────────────────────────────────────────
export interface UseNoteChangeHandlerParams {
  activeNoteUid: string | null;
  /** Refs managed by parent — shared across hooks */
  isIncomingSyncRef: React.MutableRefObject<boolean>;
  notesRef: React.MutableRefObject<any[]>;
  lastLoadedNoteIdRef: React.MutableRefObject<any>;
  /** Timestamp of last save — shared across all document types for focus fetch throttling */
  lastSaveCallRef: React.MutableRefObject<number>;
  /** Functions from parent hooks */
  bumpContentVersion: () => number;
  saveNote: (note: Note) => Promise<boolean>;
  setNotes: React.Dispatch<React.SetStateAction<Note[]>>;
  broadcastMessage: (type: any, draftType: any, id: any) => void;
  syncDrafts: () => Promise<void>;
  /** State values */
  isNoteItemLoading: boolean;
  edits: OpenFileEdits;
}

// ──────────────────────────────────────────
// Return type
// ──────────────────────────────────────────
export interface UseNoteChangeHandlerReturn {
  /** Callback for WorkspaceContent — handles debounced auto-save */
  handleNoteChange: (content: string) => void;
  /** Ref for 800ms IndexedDB save debounce — shared with useAutoSave + NotesPage */
  notesSaveTimeout: React.MutableRefObject<NodeJS.Timeout | null>;
  /** Ref for 1600ms cloud sync debounce — internal + NotesPage cleanup */
  noteCloudSyncTimeoutRef: React.MutableRefObject<NodeJS.Timeout | null>;
  /** Saves the text that waits for its timer now, and ends when a save that already runs has ended. */
  saveNoteNow: () => Promise<void>;
  /** Drops the edit that is not saved yet; with a uid, only when it belongs to that note */
  cancelPendingNoteSaves: (uid?: string) => void;
}

// ──────────────────────────────────────────
// Hook
// ──────────────────────────────────────────
/**
 * Manages note content change lifecycle:
 *  - Stage 1: 800ms idle → IndexedDB (local draft)
 *  - Stage 2: 1600ms idle → Cloud (syncDrafts to Supabase)
 *
 * Extracted from App.tsx to keep notes-specific saving logic contained.
 */
export function useNoteChangeHandler(params: UseNoteChangeHandlerParams): UseNoteChangeHandlerReturn {
  const {
    activeNoteUid,
    isIncomingSyncRef,
    notesRef,
    lastLoadedNoteIdRef,
    lastSaveCallRef,
    bumpContentVersion,
    saveNote,
    setNotes,
    broadcastMessage,
    syncDrafts,
    isNoteItemLoading,
    edits,
  } = params;

  // ── Timeout refs (owned by this hook) ──
  const notesSaveTimeout = useRef<NodeJS.Timeout | null>(null);
  const noteCloudSyncTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  /** What the timer will do. */
  const waitingSaveRef = useRef<(() => Promise<void>) | null>(null);

  // ── Stable refs to avoid stale closures ──
  const syncDraftsRef = useRef(syncDrafts);
  syncDraftsRef.current = syncDrafts;

  const handleNoteChange = useCallback((content: string) => {
    if (!activeNoteUid) return;

    // Prevent loop: If this change came from another tab's sync, DON'T save it back
    if (isIncomingSyncRef.current) return;

    const noteId = activeNoteUid;
    // Track edit version — selectNote checks this to avoid overwriting user edits
    bumpContentVersion();
    edits.loaded = null;

    // ⚡ Do NOT call setNotes here — it causes full React re-render on every keystroke.
    // Tiptap manages its own content internally via ProseMirror.
    // State is updated only when saving (800ms debounce below).

    // Clear BOTH timers on every keystroke (IndexedDB + Cloud)
    if (notesSaveTimeout.current) clearTimeout(notesSaveTimeout.current);
    if (noteCloudSyncTimeoutRef.current) clearTimeout(noteCloudSyncTimeoutRef.current);
    edits.waiting = null;
    waitingSaveRef.current = null;

    // SAFETY: Note ID Validation Guard
    if (lastLoadedNoteIdRef.current !== activeNoteUid) return;

    const write = async () => {
      const n = notesRef.current.find((n: any) => String(n.uid) === String(noteId));
      if (!n) return true;
      // CRITICAL: We must use the 'content' argument from the outer scope
      // which contains the LATEST change, rather than 'n.content' from
      // the potentially stale 'notes' state array.
      const saved = await saveNote({ ...n, content });
      // Update local content cache for instant reload
      if (saved) saveContentCache(n.uid as string, n.title || 'Untitled', content);
      // Update notes state now (only once per save, not per keystroke)
      setNotes((prev: any[]) => prev.map((n: any) => n.uid === noteId ? { ...n, content } : n));
      return saved;
    };

    const save = async () => {
      waitingSaveRef.current = null;
      // Load latest or Restore version is replacing this note: it drops this edit once the new content is on screen, and
      // lets it go on when that content could not be loaded (BUG-191).
      if (edits.replacing === noteId) { schedule(HELD_EDIT_RETRY_MS); return; }
      // SAFETY: a note that is still being opened is not saved. A refresh does not count: it keeps the edit on screen.
      if (isNoteItemLoading) { edits.waiting = null; return; }

      const timer = notesSaveTimeout.current;
      const writing = write();
      edits.writing = writing;
      const isSaved = await writing;
      lastSaveCallRef.current = Date.now();
      if (!isSaved) {
        // The edit goes on waiting, so that no reload replaces it. `FailedSaves` tries it again (BUG-200).
        if (notesSaveTimeout.current === timer) notesSaveTimeout.current = null;
        return;
      }
      if (notesSaveTimeout.current === timer) edits.waiting = null;
      broadcastMessage(BroadcastMessageType.DRAFT_UPDATED, DraftType.NOTES, noteId);
    };

    const schedule = (delay: number) => {
      if (noteCloudSyncTimeoutRef.current) clearTimeout(noteCloudSyncTimeoutRef.current);
      // Stage 1: 400ms idle → IndexedDB (silent, no UI indicator — Notion-like)
      notesSaveTimeout.current = setTimeout(save, delay);
      waitingSaveRef.current = save;
      // Stage 2: 600ms later → Cloud (syncDrafts — syncs pending IndexedDB drafts to Supabase)
      noteCloudSyncTimeoutRef.current = setTimeout(async () => {
        await syncDraftsRef.current();
      }, delay + 600);
    };
    edits.waiting = noteId;
    schedule(400);
  }, [
    activeNoteUid,
    isIncomingSyncRef,
    bumpContentVersion,
    notesRef,
    lastLoadedNoteIdRef,
    saveNote,
    setNotes,
    broadcastMessage,
    isNoteItemLoading,
    edits,
  ]);

  const cancelPendingNoteSaves = useCallback((uid?: string) => {
    if (uid !== undefined && edits.waiting !== uid) return;
    if (notesSaveTimeout.current) clearTimeout(notesSaveTimeout.current);
    if (noteCloudSyncTimeoutRef.current) clearTimeout(noteCloudSyncTimeoutRef.current);
    notesSaveTimeout.current = null;
    noteCloudSyncTimeoutRef.current = null;
    waitingSaveRef.current = null;
    edits.waiting = null;
  }, [edits]);

  const saveNoteNow = useCallback(async () => {
    const save = waitingSaveRef.current;
    if (save && notesSaveTimeout.current) clearTimeout(notesSaveTimeout.current);
    await save?.();
    await edits.writing.catch(() => {});
  }, [edits]);

  return {
    handleNoteChange,
    notesSaveTimeout,
    noteCloudSyncTimeoutRef,
    saveNoteNow,
    cancelPendingNoteSaves,
  };
}
