import type { Drawing } from '../types';
import { apiFetch } from './api';

/** Why a Drawing could not be opened: it does not exist (any more) for this user, or its content did not arrive. */
export interface DrawingLoadFailure {
  /** The identifier it was opened with. */
  uid: string;
  reason: 'missing' | 'failed';
}

export type LoadedDrawing =
  | { drawing: Drawing; failure?: undefined; isUnreachable?: undefined }
  | { drawing?: undefined; failure: DrawingLoadFailure['reason']; /** No usable answer arrived at all. */ isUnreachable?: boolean };

/** Reads a Drawing from the server. A failure is never an empty file: that would be saved over the real one (BUG-202). */
export async function loadDrawing(uid: string): Promise<LoadedDrawing> {
  try {
    const res = await apiFetch(`/api/drawings/${uid}`);
    if (!res.ok) return { failure: res.status === 404 ? 'missing' : 'failed' };
    const drawing = await res.json();
    return drawing.is_deleted ? { failure: 'missing' } : { drawing };
  } catch {
    return { failure: 'failed', isUnreachable: true };
  }
}
