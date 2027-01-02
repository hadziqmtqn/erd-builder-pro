import { useMemo, useSyncExternalStore } from 'react';
import { apiFetch } from './api';
import { ChangeSignal } from './change-signal';
import { listGuestFiles } from './guest-files';
import { knownFile, rememberFiles, useKnownNames } from './known-files';
import { fileKey, type ListedFile } from './listed-file';
import { named, notify } from './notify';
import { ScopedLoader, type LoadScope } from './scoped-loader';
import { isTrashed, useTrashVersion } from './trashed-files';

/**
 * ERD-014.5: the files that the user keeps at the top of their own sidebar, for the workspace in use. The server decides
 * on every request which of them the user may open. A Guest has no account, so this browser keeps the list.
 */
const GUEST_KEY = 'pinned-files';

const signal = new ChangeSignal();
/** Null until they are loaded, and where files cannot be pinned. */
let pins: ListedFile[] | null = null;
let isGuest = false;
/** What was asked before: the requests go one by one, so the last click wins. */
let writes: Promise<unknown> = Promise.resolve();

function show(next: ListedFile[] | null): void {
  pins = next;
  for (const pin of next ?? []) if (pin.type !== 'db-client') rememberFiles(pin.type, [{ id: pin.id, uid: pin.uid, title: pin.title, project_id: pin.projectId }]);
  signal.emit();
}

function readGuestKeys(): string[] {
  try {
    const keys = JSON.parse(localStorage.getItem(GUEST_KEY) ?? '[]');
    return Array.isArray(keys) ? keys.filter(key => typeof key === 'string') : [];
  } catch { return []; }
}

async function load(): Promise<ListedFile[]> {
  await writes;
  if (isGuest) {
    const files = await listGuestFiles(readGuestKeys());
    return files.map(({ type, id, uid, name, project }) => ({ type, id, uid: String(uid ?? id), title: name || 'Untitled', projectId: project ? String(project.id) : null, projectName: project?.name ?? null }));
  }
  const response = await apiFetch('/api/pins');
  if (!response.ok) throw new Error('Failed to load pinned files');
  const { data } = await response.json() as { data: any[] };
  return data.map(row => ({
    type: row.type, id: row.id, uid: row.uid, title: row.title || 'Untitled', userId: row.user_id,
    projectId: row.project_id == null ? null : String(row.project_id), projectName: row.project_name,
  }));
}

const loader = new ScopedLoader<ListedFile[]>({ load, show });

/** Starts or stops the list for a user in a workspace; null for nobody. */
export function followPinnedFiles(scope: LoadScope | null): void {
  isGuest = Boolean(scope?.isGuest);
  loader.follow(scope);
}
export const reloadPinnedFiles = loader.reload;

async function store(file: ListedFile, isPinned: boolean): Promise<void> {
  if (isGuest) {
    const rest = readGuestKeys().filter(key => key !== fileKey(file));
    localStorage.setItem(GUEST_KEY, JSON.stringify(isPinned ? [...rest, fileKey(file)] : rest));
    return;
  }
  const response = await apiFetch(`/api/pins/${file.type}/${encodeURIComponent(file.uid)}`, { method: isPinned ? 'PUT' : 'DELETE' });
  if (!response.ok) throw new Error('Failed to change a pinned file');
}

/** Pins or unpins a file: the sidebar shows it at once. False when it could not be stored; then it is as it was before. */
export async function setPinned(file: ListedFile, isPinned: boolean): Promise<boolean> {
  if (!pins) return false;
  const scope = loader.current;
  const place = pins.findIndex(pin => fileKey(pin) === fileKey(file));
  const without = () => (pins ?? []).filter(pin => fileKey(pin) !== fileKey(file));
  if (isPinned !== place >= 0) show(isPinned ? [...pins, file] : without());
  loader.forgetRunning();
  const write = writes.then(() => store(file, isPinned));
  writes = write.catch(() => undefined);
  const isStored = await write.then(() => true, () => false);
  // Another workspace is open by now: its list never held this file.
  if (loader.current !== scope) return isStored;
  if (!isStored && pins) {
    const rest = without();
    if (!isPinned) rest.splice(place < 0 ? rest.length : place, 0, file);
    show(rest);
    notify.error(named(file.title, isPinned ? 'was not pinned' : 'was not unpinned'), {
      id: `pin:${fileKey(file)}`, description: 'The server did not answer. Your file is safe.', action: { label: 'Try again', onClick: () => void setPinned(file, isPinned) },
    });
  }
  void loader.reload();
  return isStored;
}

/** The pinned files with their newest names, without one that has just gone to the Trash. Null where files cannot be pinned. */
export function usePinnedFiles(): ListedFile[] | null {
  const all = useSyncExternalStore(signal.subscribe, () => pins, () => null);
  const trash = useTrashVersion();
  const names = useKnownNames();
  return useMemo(() => all && all.filter(pin => !isTrashed(fileKey(pin))).map(pin => {
    const title = pin.type === 'db-client' ? undefined : knownFile(pin.type, pin.uid)?.title;
    return title && title !== pin.title ? { ...pin, title } : pin;
  }), [all, trash, names]);
}
