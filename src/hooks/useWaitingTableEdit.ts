import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';
import type { Entity } from '@/types';

type UpdateEntity = (entity: Entity, options?: { immediate?: boolean }) => Promise<void | boolean>;
/** Sends the edit that waits in the table editor, and gives false when it could not be saved. Null while nothing waits. */
export type WaitingEditRef = MutableRefObject<(() => void | Promise<void | boolean>) | null>;

interface WaitingTableEditParams {
  activeDiagramId: number | string | null;
  view: string;
  handleEntityUpdate: UpdateEntity;
  flushAutoSave: () => Promise<void>;
  syncDrafts: () => Promise<void>;
}

/**
 * An edit made with a button in the table editor waits there for 300 ms, so that a drag in the color picker is one edit.
 * Until then neither the canvas nor the auto-save knows about it, so whatever leaves the file or the page has to send it
 * first (BUG-183). Closing the editor sends it too, see `useEditingEntity`.
 */
export function useWaitingTableEdit({ activeDiagramId, view, handleEntityUpdate, flushAutoSave, syncDrafts }: WaitingTableEditParams) {
  const waitingTableEditRef: WaitingEditRef = useRef(null);

  // An editor that closes because another file opens sends its edit after that file was rendered. The handler of the last
  // commit still belongs to the file of the editor.
  const committedUpdateRef = useRef(handleEntityUpdate);
  useEffect(() => { committedUpdateRef.current = handleEntityUpdate; }, [handleEntityUpdate]);
  const updateTable = useCallback<UpdateEntity>((...args) => committedUpdateRef.current(...args), []);
  // The file can be left one render before the route changes and its editor closes.
  useEffect(() => () => { void waitingTableEditRef.current?.(); }, [activeDiagramId, view]);

  const flushAutoSaveRef = useRef(flushAutoSave);
  flushAutoSaveRef.current = flushAutoSave;
  async function flushPendingSaves() {
    do {
      if (waitingTableEditRef.current) {
        if (await waitingTableEditRef.current() === false) throw new Error('Could not save the diagram.');
        await syncDrafts();
      }
      // The version of now: an older one would save the canvas without the edit that was just sent.
      await flushAutoSaveRef.current();
      // The table can still be edited during the save and the upload.
    } while (waitingTableEditRef.current);
  }

  useEffect(() => {
    const sendWhenHidden = () => {
      if (document.visibilityState === 'hidden') void waitingTableEditRef.current?.();
    };
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!waitingTableEditRef.current) return;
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

  return { waitingTableEditRef, updateTable, flushPendingSaves };
}
