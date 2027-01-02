import { apiFetch } from './api';
import type { FileTypeKey } from './file-types';
import { findGuestFile } from './guest-files';
import { localPersistence } from './localPersistence';

const API = { notes: 'notes', erd: 'diagrams', flowchart: 'flowcharts', drawings: 'drawings', 'db-client': 'db-clients' } as const;

/** Takes a file out of the Trash, with everything it had: only its place in the Trash was stored. False when it is still there. */
export async function restoreFile(type: FileTypeKey, uid: string, isGuest: boolean): Promise<boolean> {
  try {
    if (!isGuest) return (await apiFetch(`/api/${API[type]}/${encodeURIComponent(uid)}/restore`, { method: 'POST' })).ok;
    const file = type === 'db-client' ? null : await findGuestFile(type, uid);
    if (!file) return false;
    await localPersistence.saveResource({ ...file, is_deleted: false, deleted_at: undefined });
    return true;
  } catch {
    return false;
  }
}
