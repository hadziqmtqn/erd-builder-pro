import { apiFetch, getApiBaseUrl } from './api';
import type { PaneFile } from './file-panes';

/** What the Share panel of a file holds. `days` is the text of the Duration field; empty means forever. */
export interface ShareDraft { isPublic: boolean; code: string; days: string }

export interface StoredShare { is_public?: boolean; share_token?: string | null; expiry_date?: string | null }

const DAY = 24 * 60 * 60 * 1000;
const LINK_TYPE: Record<PaneFile['type'], string> = { erd: 'diagram', notes: 'note', drawings: 'drawing', flowchart: 'flowchart' };
const ENDPOINT: Record<PaneFile['type'], string> = { erd: 'diagrams', notes: 'notes', drawings: 'drawings', flowchart: 'flowcharts' };

/** The page of the Desktop app is `tauri://localhost`, which no browser can open; its server has an address. */
const webOrigin = () => /^https?:/.test(window.location.origin) ? window.location.origin : getApiBaseUrl();

export const publicLink = (type: PaneFile['type'], uid: string, origin = webOrigin()): string =>
  `${origin}/view/${LINK_TYPE[type]}/${uid}`;

export function readShare(stored: StoredShare | null | undefined, now = Date.now()): ShareDraft {
  const left = stored?.expiry_date ? Math.ceil((new Date(stored.expiry_date).getTime() - now) / DAY) : 0;
  return { isPublic: Boolean(stored?.is_public), code: stored?.share_token ?? '', days: left > 0 ? String(left) : '' };
}

export const sameShare = (a: ShareDraft, b: ShareDraft): boolean => a.isPublic === b.isPublic && a.code === b.code && a.days === b.days;

/** Null when the field can be saved. */
export function daysProblem(days: string): string | null {
  if (!days.trim()) return null;
  const number = Number(days);
  return Number.isInteger(number) && number >= 1 && number <= 3650 ? null : 'Use a whole number from 1 to 3650, or leave it empty.';
}

/** When the link stops working; null means never. */
export function expiryOf(days: string, now = Date.now()): Date | null {
  return days.trim() && !daysProblem(days) ? new Date(now + Number(days) * DAY) : null;
}

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Eight letters and digits without the ones that look alike. */
export const newAccessCode = (): string =>
  Array.from(crypto.getRandomValues(new Uint32Array(8)), value => CODE_LETTERS[value % CODE_LETTERS.length]).join('');

/** Stores the settings on the server. Answers what it holds now. */
export async function saveShare(type: PaneFile['type'], id: string | number, draft: ShareDraft): Promise<StoredShare> {
  const stored: StoredShare = { is_public: draft.isPublic, share_token: draft.code, expiry_date: expiryOf(draft.days)?.toISOString() ?? null };
  const response = await apiFetch(`/api/${ENDPOINT[type]}/${id}/share`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(stored),
  });
  if (!response.ok) throw new Error(`Share settings were not saved (HTTP ${response.status})`);
  return stored;
}
