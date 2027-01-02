import { useCallback, useEffect, useRef, useState } from 'react';
import { named, notify } from '@/lib/notify';
import { countOf, trashKey, type RestoreAnswer, type TrashItem, type TrashList, type TrashRef, type TrashType, type UndoItem } from '@/lib/trash';
import { trashApi } from '@/lib/trash-api';
import { trashChanged, useTrashVersion } from '@/lib/trashed-files';
import { useWorkspace } from '@/providers/WorkspaceContext';

const MESSAGE = 'trash-page';
/** An item to restore, with what its message says. */
export interface Restoring extends TrashRef { name: string; project_name: string | null; files?: unknown[] }

/** The Trash of the active workspace, and what can be done with it. The page has its own list, loaded again when something goes to the Trash or comes back. */
export function useTrash() {
  const { isGuest, refreshFileLists } = useWorkspace();
  const api = trashApi(isGuest);
  const [list, setList] = useState<TrashList | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const version = useTrashVersion();
  const isLeft = useRef(false);
  // Undo works only in the workspace of the items, so its message goes away with the page.
  useEffect(() => { isLeft.current = false; return () => { isLeft.current = true; notify.dismiss(MESSAGE); }; }, []);

  useEffect(() => {
    let isLate = false;
    trashApi(isGuest).list()
      .then(next => { if (!isLate) { setList(next); setHasFailed(false); } })
      .catch(() => { if (!isLate) setHasFailed(true); });
    return () => { isLate = true; };
  }, [isGuest, version, attempt]);
  const reload = useCallback(() => { setHasFailed(false); setAttempt(count => count + 1); }, []);

  /** A button in a message, as long as this page is open. */
  const offer = (label: string, run: () => unknown) => isLeft.current ? undefined : { label, onClick: () => void run() };
  const changed = (items: TrashRef[]) => {
    trashChanged();
    void refreshFileLists(new Set(items.map((item): TrashType => item.type)));
  };

  const undo = async (items: UndoItem[], name: string): Promise<void> => {
    const isBack = await api.undo(items).catch(() => null);
    if (isBack) changed(items);
    else if (isBack === false) notify.error(named(name, 'stays restored'), { id: MESSAGE, description: 'Something in it has changed since.' });
    else notify.error(named(name, 'not put back'), { id: MESSAGE, description: 'The server did not answer. Nothing was changed.', action: offer('Try again', () => undo(items, name)) });
  };

  const sayRestored = (items: Restoring[], answer: RestoreAnswer, projects: string[]) => {
    const done = new Set(answer.restored.map(trashKey));
    const restored = items.filter(item => done.has(trashKey(item)));
    const failed = items.length - restored.length;
    const one = restored.length === 1 ? restored[0] : null;
    const name = one?.name ?? countOf(restored.length, 'item');
    if (failed > 0) {
      const reason = answer.failed.find(({ message }) => message)?.message;
      notify.error(items.length === 1 ? named(items[0].name, 'was not restored') : `${failed} of ${countOf(items.length, 'item')} not restored`,
        { id: MESSAGE, description: reason ?? (failed === 1 ? 'It is no longer in the Trash, or you can no longer restore it.' : 'They are no longer in the Trash, or you can no longer restore them.'),
          action: answer.undo.length > 0 ? offer('Undo', () => undo(answer.undo, name)) : undefined });
      return;
    }
    const files = one?.type === 'project' ? one.files?.length ?? 0 : 0;
    const description = projects.length === 1 ? `${projects[0]} is back in your projects.` : projects.length > 1 ? `Their ${projects.length} projects are back too.`
      : !one ? 'Each file is back in its own project.'
        : one.type !== 'project' ? `It is back in ${one.project_name ?? 'General'}.`
          : files === 0 ? undefined : files === 1 ? 'Its file is back too.' : `Its ${files} files are back too.`;
    notify.success(named(name, 'restored'), { id: MESSAGE, description, action: offer('Undo', () => undo(answer.undo, name)) });
  };

  /** False when the server did not answer. `projects` are the names of the Projects that come back with their file. */
  const restore = async (items: Restoring[], projects: string[] = []): Promise<boolean> => {
    const answer = await api.restore(items, projects.length > 0).catch(() => null);
    if (!answer) {
      if (projects.length === 0) notify.error(items.length === 1 ? named(items[0].name, 'was not restored') : `${countOf(items.length, 'item')} not restored`,
        { id: MESSAGE, description: 'The server did not answer. Nothing was changed.', action: offer('Try again', () => restore(items)) });
      return false;
    }
    sayRestored(items, answer, projects);
    changed(answer.undo);
    return true;
  };

  /** True when the dialog can close, else the reason that nothing was deleted, or false when the server did not answer. */
  const remove = async (items: TrashItem[], isAll: boolean): Promise<boolean | string> => {
    const answer = await api.remove(items).catch(() => null);
    if (!answer) return false;
    const { deleted, failed } = answer;
    if (failed.length > 0 && deleted.length === 0 && failed.every(({ reason }) => reason !== 'not_found')) return failed.find(({ message }) => message)?.message ?? false;
    changed(deleted);
    const total = deleted.length + failed.length;
    if (failed.length > 0) notify.error(total === 1 ? named(items[0].name, 'was not deleted') : `${failed.length} of ${countOf(total, 'item')} not deleted`,
      { id: MESSAGE, description: failed.find(({ message }) => message)?.message ?? (failed.every(({ reason }) => reason === 'not_found') ? 'No longer in the Trash, or you can no longer delete it.' : failed.length === 1 ? 'It is still in the Trash.' : 'They are still in the Trash.') });
    else if (isAll) notify.success('Trash is empty', { id: MESSAGE });
    else notify.success(named(items.length === 1 ? items[0].name : countOf(items.length, 'item'), 'deleted forever'), { id: MESSAGE });
    return true;
  };

  return { list, hasFailed: hasFailed && !list, reload, restore, remove };
}
