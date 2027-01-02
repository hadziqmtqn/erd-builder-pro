import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { dayText, restoreUntil, type LibraryItem, type LibraryPage, type LibrarySort, type LibraryTab } from '@/lib/library';
import { notify } from '@/lib/notify';
import { formatBytes } from '@/lib/storage-size';
import { countOfImages } from '@/lib/usage';

export interface LibraryQuery { tab: LibraryTab; sort: LibrarySort; q: string; page: number }

const MESSAGE = 'library';

const send = (method: 'POST' | 'DELETE', path: string, body?: object) => apiFetch(path, {
  method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
});

/** One page of the Library of the active workspace, and what can be done with its images. */
export function useLibrary({ tab, sort, q, page }: LibraryQuery) {
  const [data, setData] = useState<LibraryPage | null>(null);
  // The tab that the images belong to: those of the tab before it must not show under this one.
  const [loadedTab, setLoadedTab] = useState<LibraryTab | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const isLeft = useRef(false);
  const reload = useCallback(() => { if (!isLeft.current) setVersion(count => count + 1); }, []);
  // Undo works only in the workspace of the image, so its message goes away with the page.
  useEffect(() => { isLeft.current = false; return () => { isLeft.current = true; notify.dismiss(MESSAGE); }; }, []);

  useEffect(() => {
    let isLate = false;
    const load = async () => {
      const response = await apiFetch(`/api/library?${new URLSearchParams({ tab, sort, q, page: String(page) })}`);
      if (!response.ok) throw new Error('The Library did not load');
      return await response.json() as LibraryPage;
    };
    load()
      .then(next => { if (!isLate) { setData(next); setHasFailed(false); } })
      .catch(() => { if (!isLate) setHasFailed(true); })
      .finally(() => { if (!isLate) setLoadedTab(tab); });
    return () => { isLate = true; };
  }, [tab, sort, q, page, version]);

  const restore = async (body: { key: string } | { deleted_at: string }, count: number): Promise<void> => {
    const what = count === 1 ? 'Image' : 'Images';
    const response = await send('POST', '/api/library/restore', body).catch(() => null);
    if (response?.ok) {
      notify.success(`${what} restored`, { id: MESSAGE });
    } else if (response?.status === 409) {
      notify.error(`${what} not restored`, { id: MESSAGE, description: 'There is not enough storage left. Free some space first.' });
    } else if (response?.status === 404) {
      notify.error(`${what} not restored`, { id: MESSAGE, description: count === 1 ? 'It is no longer under Deleted, or you can no longer restore it.' : 'They are no longer under Deleted, or you can no longer restore them.' });
    } else {
      notify.error(`${what} not restored`, { id: MESSAGE, description: 'Look under Deleted in the Library.', action: offer('Try again', () => restore(body, count)) });
    }
    reload();
  };

  /** A button in a message, as long as this workspace is open. */
  const offer = (label: string, run: () => Promise<void>) => isLeft.current ? undefined : { label, onClick: () => void run() };

  /** Deletes one image at once; Undo in the message brings it back. */
  const remove = async (item: LibraryItem): Promise<void> => {
    const response = await send('DELETE', '/api/library', { key: item.key }).catch(() => null);
    if (response?.ok) {
      notify.success('Image deleted', { id: MESSAGE, description: `You can restore it until ${dayText(restoreUntil(new Date()))}.`, action: offer('Undo', () => restore({ key: item.key }, 1)) });
    } else if (response?.status === 409) {
      notify.error('Image not deleted', { id: MESSAGE, description: 'A file uses it again.' });
    } else if (response?.status === 404) {
      notify.error('Image not deleted', { id: MESSAGE, description: 'It is no longer in the Library, or you can no longer delete it.' });
    } else {
      notify.error('Image not deleted', { id: MESSAGE, description: 'The server did not answer. Nothing was changed.', action: offer('Try again', () => remove(item)) });
    }
    reload();
  };

  /** Deletes the unused images of every page. False when it can be tried again. */
  const removeUnused = async (): Promise<boolean> => {
    const response = await send('DELETE', '/api/library/unused').catch(() => null);
    if (response?.status === 404) {
      notify.error('No image was deleted', { id: MESSAGE, description: 'You can no longer delete the unused images of this workspace.' });
      reload();
      return true;
    }
    if (!response?.ok) return false;
    const { deleted, bytes, deleted_at } = await response.json() as { deleted: number; bytes: number; deleted_at: string };
    if (deleted === 0) notify.info('No image was deleted', { id: MESSAGE, description: 'Every image is in use.' });
    else notify.success(`${countOfImages(deleted)} deleted`, {
      id: MESSAGE, description: bytes > 0 ? `${formatBytes(bytes)} is free again.` : `You can restore them until ${dayText(restoreUntil(deleted_at))}.`,
      action: offer('Undo', () => restore({ deleted_at }, deleted)),
    });
    reload();
    return true;
  };

  const isLoading = loadedTab !== tab;
  return { data, items: isLoading || hasFailed ? [] : data?.items ?? [], isLoading, hasFailed: hasFailed && !isLoading, reload, remove, removeUnused, restore: (item: LibraryItem) => restore({ key: item.key }, 1) };
}
