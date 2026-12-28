import { useContext, useLayoutEffect, useRef } from 'react';
import { UNSAFE_NavigationContext } from 'react-router-dom';
import { savedBeforeLeaving, UnsavedChangesError, type FailedSaves } from '../lib/failed-saves';
import { reportNoteTyping, type OpenFileEdits } from '../lib/open-file-edits';
import { attachSaveGuard, type GuardedNavigator } from './useLeaveGuard';

export interface FlushOptions {
  /** False waits for this browser only; the upload follows later. */
  upload?: boolean;
}

interface SaveBeforeLeavingParams {
  failedSaves: FailedSaves;
  /** Saves what waits in the editor, the table editor and the auto-save. */
  flush: (options?: FlushOptions) => Promise<void>;
  /** Saves the text of a Note that waits for its timer. */
  saveNoteNow: () => Promise<void>;
  activeNoteUid: string | null;
  edits: OpenFileEdits[];
  isLocalSavingRef: { current: boolean };
  waitingTableEditRef: { current: unknown };
  triggerDebouncedSync: () => void;
  /** The path of the page that is shown. */
  pathnameRef: { current: string };
  /** A split-view pane does not guard the address: `FileWorkspace` saves the panes before it closes them. */
  guardsAddress: boolean;
}

/**
 * Nothing leaves a file while the browser refuses to store its edit (BUG-200). `flushPendingSaves` throws an
 * `UnsavedChangesError` then; a link and Back wait until the edit is stored, and the file stays open when it is not.
 */
export function useSaveBeforeLeaving(params: SaveBeforeLeavingParams) {
  const latest = useRef(params);
  latest.current = params;

  const mustSave = () => {
    const { failedSaves, activeNoteUid, edits, isLocalSavingRef, waitingTableEditRef } = latest.current;
    if (activeNoteUid) reportNoteTyping(activeNoteUid);
    return failedSaves.isUnsaved || isLocalSavingRef.current || !!waitingTableEditRef.current || edits.some(({ waiting }) => waiting !== null);
  };
  const mustSaveRef = useRef(mustSave);

  const flushPendingSaves = async (options?: FlushOptions) => {
    const { failedSaves, activeNoteUid, saveNoteNow } = latest.current;
    const hasEdit = mustSave();
    if (activeNoteUid) await saveNoteNow();
    try {
      await latest.current.flush(options);
    } catch (error) {
      if (failedSaves.size === 0) throw error;
      failedSaves.remind();
      throw new UnsavedChangesError();
    }
    if (!await failedSaves.retry()) throw new UnsavedChangesError();
    if (hasEdit && options?.upload === false) latest.current.triggerDebouncedSync();
  };
  const flushRef = useRef(flushPendingSaves);

  const { navigator } = useContext(UNSAFE_NavigationContext) as unknown as { navigator: GuardedNavigator };
  const { guardsAddress } = params;
  useLayoutEffect(() => {
    if (!guardsAddress) return;
    return attachSaveGuard(navigator, {
      path: () => latest.current.pathnameRef.current,
      mustSave: () => mustSaveRef.current(),
      // Any other problem, such as a file that is gone, must not keep the user on the page.
      save: () => savedBeforeLeaving(() => flushRef.current({ upload: false })).catch(() => latest.current.failedSaves.size === 0),
    });
  }, [navigator, guardsAddress]);

  return flushRef.current;
}
