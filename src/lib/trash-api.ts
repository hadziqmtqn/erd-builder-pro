import { apiFetch } from './api';
import { deleteGuestItems, listGuestTrash, restoreGuestItems, undoGuestRestore } from './guest-trash';
import type { DeleteAnswer, RestoreAnswer, TrashList, TrashRef, UndoItem } from './trash';

export interface TrashApi {
  list: () => Promise<TrashList>;
  restore: (items: TrashRef[], withProjects: boolean) => Promise<RestoreAnswer>;
  /** False when something has changed since, so that nothing went back. */
  undo: (items: UndoItem[]) => Promise<boolean>;
  remove: (items: TrashRef[]) => Promise<DeleteAnswer>;
}

const refs = (items: TrashRef[]) => items.map(({ type, id }) => ({ type, id }));
const post = (path: string, body: object) => apiFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
async function read<T>(request: Promise<Response>): Promise<T> {
  const response = await request;
  if (!response.ok) throw new Error('The Trash did not answer');
  return await response.json() as T;
}

/** One request deletes at most this many, so a very full Trash can be emptied as well. */
const BATCH = 500;

const SERVER: TrashApi = {
  list: () => read(apiFetch('/api/trash')),
  restore: (items, withProjects) => read(post('/api/trash/restore', { items: refs(items), with_projects: withProjects })),
  undo: async items => {
    const response = await post('/api/trash/undo', { items });
    if (!response.ok && response.status !== 409) throw new Error('The Trash did not answer');
    return response.ok;
  },
  remove: async items => {
    const answer: DeleteAnswer = { deleted: [], failed: [] };
    for (let start = 0; start < items.length; start += BATCH) {
      const batch = refs(items.slice(start, start + BATCH));
      const part = await read<DeleteAnswer>(post('/api/trash/delete', { items: batch })).catch((error: unknown) => {
        if (start === 0) throw error;
        return { deleted: [], failed: batch.map(item => ({ ...item, reason: 'failed' as const })) };
      });
      answer.deleted.push(...part.deleted);
      answer.failed.push(...part.failed);
    }
    return answer;
  },
};

const GUEST: TrashApi = {
  list: listGuestTrash, restore: restoreGuestItems, undo: undoGuestRestore, remove: deleteGuestItems,
};

export const trashApi = (isGuest: boolean): TrashApi => isGuest ? GUEST : SERVER;
