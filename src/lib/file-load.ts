import { apiFetch } from './api';

/** Why a file could not be opened: it does not exist (any more) for this user, or its content did not arrive. */
export interface FileLoadFailure {
  /** The identifier it was opened with. */
  uid: string;
  reason: 'missing' | 'failed';
}

export type LoadedFile<T> =
  | { file: T; failure?: undefined; isUnreachable?: undefined }
  | { file?: undefined; failure: FileLoadFailure['reason']; /** No usable answer arrived at all. */ isUnreachable?: boolean };

/** Reads a file from the server. A failure is never an empty file: that would be saved over the real one (BUG-202, BUG-204). */
export async function loadFile<T>(route: 'diagrams' | 'notes' | 'drawings' | 'flowcharts' | 'db-clients', uid: string | number, init?: RequestInit): Promise<LoadedFile<T>> {
  try {
    const res = await apiFetch(`/api/${route}/${uid}`, init);
    if (!res.ok) return { failure: res.status === 404 ? 'missing' : 'failed' };
    const file = await res.json();
    return file.is_deleted ? { failure: 'missing' } : { file };
  } catch {
    return { failure: 'failed', isUnreachable: true };
  }
}
