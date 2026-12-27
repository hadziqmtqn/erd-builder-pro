import { useCallback, useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { DraftType } from '../types';
import { apiFetch } from '../lib/api';
import { editorDocumentPath, rememberShownVersion } from '../lib/diagramVersioning';
import type { OpenFileEdits } from '../lib/open-file-edits';
import { serializePaneSync } from '../lib/pane-sync';
import { LOAD_LATEST_EVENT, requestLoadLatest, setAsideDraft, type LoadLatestRequest } from './useSyncService';

/** The open Note or Flowchart, with what its feature offers to replace the content. */
export interface ReplaceableDocument {
  type: DraftType.NOTES | DraftType.FLOWCHART;
  route: 'notes' | 'flowcharts';
  uid: string;
  edits: OpenFileEdits;
  /** Drops this file's edit that is not saved yet. */
  cancelEdit: (uid: string) => void;
  /** Puts a loaded version on screen. */
  show: (loaded: any) => void;
}

async function loadLatest(route: ReplaceableDocument['route'], uid: string): Promise<any | null> {
  try {
    const response = await apiFetch(editorDocumentPath(route, uid));
    const loaded = response.ok ? await response.json() : null;
    return loaded && !loaded.is_deleted ? loaded : null;
  } catch {
    return null;
  }
}

/**
 * Load latest and Restore version (BUG-191): puts the server's version on screen and drops what was edited here, before the
 * click or while it loads. Until that version has arrived nothing is dropped, so when it cannot be loaded the edit, its
 * draft and the version they are based on are as they were, and the server still refuses to overwrite the newer version.
 * Any other view uses `refresh`.
 */
export function useReplaceActiveDocument(
  file: ReplaceableDocument | null,
  refresh: () => Promise<void>,
  setIsRefreshing: (refreshing: boolean) => void,
) {
  const latest = useRef({ file, refresh });
  latest.current = { file, refresh };

  return useCallback(async (onLoad?: () => void): Promise<void> => {
    const { file, refresh } = latest.current;
    if (!file) return refresh();
    const { type, route, uid, edits, cancelEdit, show } = file;
    edits.replacing = uid;
    setIsRefreshing(true);
    try {
      await edits.writing.catch(() => {});
      const loaded = await loadLatest(route, uid);
      if (!loaded) throw new Error('not loaded');
      // In the upload queue, so no upload that already read the old draft can send it as based on the new version.
      await serializePaneSync(() => setAsideDraft(type, loaded.uid ?? loaded.id));
      cancelEdit(uid);
      show(loaded);
      void rememberShownVersion(type, loaded);
      onLoad?.();
    } catch {
      toast.error('Could not load the latest version', {
        id: `load-latest:${type}:${uid}`,
        duration: Infinity,
        description: 'Your edits are still here and nothing was overwritten.',
        action: { label: 'Try again', onClick: () => { requestLoadLatest({ type, id: uid, onLoad }); } },
      });
    } finally {
      edits.replacing = null;
      setIsRefreshing(false);
    }
  }, [setIsRefreshing]);
}

/**
 * Lets the editor of a Note or Flowchart answer Load latest for its own file. Only a mounted editor does: in split view
 * every pane has its own workspace, and the page behind the panes shows no editor (BUG-191).
 */
export function useLoadLatestRequests(
  type: ReplaceableDocument['type'],
  document: { id?: unknown; uid?: unknown } | null | undefined,
  replaceActiveDocument: (onLoad?: () => void) => Promise<void>,
) {
  const id = document?.id;
  const uid = document?.uid;
  useEffect(() => {
    const answer = (event: Event) => {
      const request = (event as CustomEvent<LoadLatestRequest>).detail;
      if (request.type !== type || ![uid, id].some(own => own != null && String(own) === request.id)) return;
      event.preventDefault();
      void replaceActiveDocument(request.onLoad);
    };
    window.addEventListener(LOAD_LATEST_EVENT, answer);
    return () => window.removeEventListener(LOAD_LATEST_EVENT, answer);
  }, [type, id, uid, replaceActiveDocument]);
}
