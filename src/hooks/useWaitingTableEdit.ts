import { useCallback, useEffect, useRef, useState } from 'react';
import { createFollowedRef, type FollowedRef } from '@/lib/change-signal';
import type { Entity } from '@/types';
import type { FlushOptions } from './useSaveBeforeLeaving';

type UpdateEntity = (entity: Entity, options?: { immediate?: boolean }) => Promise<void | boolean>;
type UpdateRelationship = (edgeId: string, data: Record<string, any>) => Promise<void | boolean>;
/**
 * Sends the edit that waits in the table editor, and gives false when it could not be saved. Null while nothing waits.
 * With `keepsTyping` the user is still in the field, as in a hidden tab: its text stays as it is (BUG-188).
 */
export type WaitingEdit = ((options?: { keepsTyping?: boolean }) => void | Promise<void | boolean>) | null;
export type WaitingEditRef = { current: WaitingEdit };
/** The save status follows it, so "Saved" is not shown while an edit still waits. */
export type FollowedWaitingEditRef = FollowedRef<WaitingEdit>;

/**
 * Sends what waits, also what was typed during that save, before something else starts. False when it could not be saved,
 * or when `isStillHere` says that the user has left meanwhile: then it must not start.
 */
export async function sendWaitingEdit(ref: WaitingEditRef, isStillHere: () => boolean): Promise<boolean> {
  while (ref.current) {
    if (await ref.current() === false || !isStillHere()) return false;
  }
  return true;
}

interface WaitingTableEditParams {
  activeDiagramId: number | string | null;
  view: string;
  handleEntityUpdate: UpdateEntity;
  handleRelationshipUpdate?: UpdateRelationship;
  flushAutoSave: (options?: FlushOptions) => Promise<void>;
  syncDrafts: () => Promise<void>;
}

const NO_RELATIONSHIPS: UpdateRelationship = async () => {};

/** Calls the newest committed version of `save`, and keeps what it saves in `savesRef` until the browser has stored it. */
function useTrackedSave<Args extends unknown[]>(save: (...args: Args) => Promise<void | boolean>, savesRef: { current: Set<Promise<void | boolean>> }) {
  // An editor that closes because another file opens sends its edit after that file was rendered. The handler of the last
  // commit still belongs to the file of the editor.
  const committedRef = useRef(save);
  useEffect(() => { committedRef.current = save; }, [save]);
  return useCallback(async (...args: Args) => {
    const running = committedRef.current(...args);
    savesRef.current.add(running);
    try {
      return await running;
    } finally {
      savesRef.current.delete(running);
    }
  }, [savesRef]);
}

/**
 * An edit made with a button in the table editor waits there for 300 ms, so that a drag in the color picker is one edit.
 * Until then neither the canvas nor the auto-save knows about it, so whatever leaves the file or the page has to send it
 * first (BUG-183). Text that is typed there waits in the same way until its field is left (BUG-188). Closing the editor
 * sends it too, see `useEditingEntity`.
 */
export function useWaitingTableEdit({ activeDiagramId, view, handleEntityUpdate, handleRelationshipUpdate, flushAutoSave, syncDrafts }: WaitingTableEditParams) {
  const [waitingTableEditRef] = useState(() => createFollowedRef<WaitingEdit>(null));

  // An edit that was sent no longer waits, but it can still be lost until the browser has stored it.
  const savesRef = useRef(new Set<Promise<void | boolean>>());
  const updateTable = useTrackedSave(handleEntityUpdate, savesRef);
  const updateRelationship = useTrackedSave(handleRelationshipUpdate ?? NO_RELATIONSHIPS, savesRef);
  // The file can be left one render before the route changes and its editor closes.
  useEffect(() => () => { void waitingTableEditRef.current?.(); }, [activeDiagramId, view]);

  const flushAutoSaveRef = useRef(flushAutoSave);
  flushAutoSaveRef.current = flushAutoSave;
  async function flushPendingSaves(options: FlushOptions = {}) {
    do {
      if (waitingTableEditRef.current) {
        if (await waitingTableEditRef.current() === false) throw new Error('Could not save the diagram.');
        if (options.upload !== false) await syncDrafts();
      }
      // The version of now: an older one would save the canvas without the edit that was just sent.
      await flushAutoSaveRef.current(options);
      // Before the page has rendered an edit, only its own save knows about it.
      if ((await Promise.all(savesRef.current)).includes(false)) throw new Error('Could not save the diagram.');
      // The table can still be edited during the save and the upload.
    } while (waitingTableEditRef.current);
  }

  useEffect(() => {
    const sendWhenHidden = () => {
      if (document.visibilityState === 'hidden') void waitingTableEditRef.current?.({ keepsTyping: true });
    };
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!waitingTableEditRef.current && !savesRef.current.size) return;
      event.preventDefault();
      event.returnValue = '';
    };
    document.addEventListener('visibilitychange', sendWhenHidden);
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', sendWhenHidden);
      window.removeEventListener('beforeunload', warnBeforeUnload);
    };
  }, []);

  return { waitingTableEditRef, updateTable, updateRelationship, flushPendingSaves };
}
