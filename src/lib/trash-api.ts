import { apiFetch } from './api';
import { deleteGuestItems, listGuestTrash, restoreGuestItems, undoGuestRestore } from './guest-trash';
import type { DeleteAnswer, RestoreAnswer, TrashList, TrashRef, UndoItem } from './trash';

export interface TrashApi {
  list: () => Promise<TrashList>;
  restore: (items: TrashRef[], withProjects: boolean) => Promise<RestoreAnswer>;
  /** False when something has changed since, so that nothing went back. */
  undo: (items: UndoItem[]) => Promise<boolean>;
  remove: (items: TrashRef[]) => Promise<DeleteAnswer>;
  /** Everything of the user that was there when the list was loaded. */
  empty: (list: TrashList) => Promise<DeleteAnswer>;
}

const refs = (items: TrashRef[]) => items.map(({ type, id }) => ({ type, id }));
const post = (path: string, body: object) => apiFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
async function read<T>(request: Promise<Response>): Promise<T> {
  const response = await request;
  if (!response.ok) throw new Error('The Trash did not answer');
  return await response.json() as T;
}

const SERVER: TrashApi = {
  list: () => read(apiFetch('/api/trash')),
  restore: (items, withProjects) => read(post('/api/trash/restore', { items: refs(items), with_projects: withProjects })),
  undo: async items => {
    const response = await post('/api/trash/undo', { items });
    if (!response.ok && response.status !== 409) throw new Error('The Trash did not answer');
    return response.ok;
  },
  remove: items => read(post('/api/trash/delete', { items: refs(items) })),
  empty: ({ listed_at }) => read(apiFetch(`/api/trash?before=${encodeURIComponent(listed_at)}`, { method: 'DELETE' })),
};

const GUEST: TrashApi = {
  list: listGuestTrash, restore: restoreGuestItems, undo: undoGuestRestore, remove: deleteGuestItems,
  empty: ({ items }) => deleteGuestItems(items),
};

export const trashApi = (isGuest: boolean): TrashApi => isGuest ? GUEST : SERVER;
