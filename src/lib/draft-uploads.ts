import type { Draft } from './localPersistence';
import { draftChain } from './draft-lineage';
import { draftSignal } from './unsent-drafts';

type DraftKey = Pick<Draft, 'type' | 'id' | 'owner_user_id'>;
const keyOf = (draft: DraftKey) => `${draft.owner_user_id ?? ''}:${draft.type}:${draft.id}`;

/** Uploads that the server did not take, by file; `updatedAt` tells whether the draft was edited since. Shared by the split-view panes. */
const failures = new Map<string, { updatedAt: number; isRefused: boolean; at: number }>();

/** Files whose draft was refused because someone else saved first. */
const conflicts = new Set<string>();

/** With `isRefused` the server answered that this user cannot save the file, so sending the same draft again changes nothing. */
export const noteFailedUpload = (draft: Draft, isRefused: boolean): void => {
  failures.set(keyOf(draft), { updatedAt: draft.updated_at, isRefused, at: Date.now() });
  conflicts.delete(keyOf(draft));
  draftSignal.emit();
};
/** Someone else saved first: the draft waits for the user's choice, not for the server. */
export const noteConflictedUpload = (draft: Draft): void => {
  failures.delete(keyOf(draft));
  conflicts.add(keyOf(draft));
  draftSignal.emit();
};
/** The draft is gone, for example because the latest version took its place: what happened to it says nothing about the next one. */
export const forgetUpload = (draft: DraftKey): void => {
  failures.delete(keyOf(draft));
  conflicts.delete(keyOf(draft));
  draftSignal.emit();
};
export const forgetUploads = (): void => {
  failures.clear();
  conflicts.clear();
  draftSignal.emit();
};
/** Why the round of retries that began at `since` leaves this draft out: the server refused it, or this round already tried it. */
export const leftOutOfRetry = (draft: Draft, since: number): 'refused' | 'tried' | null => {
  const failure = failures.get(keyOf(draft));
  if (failure?.updatedAt !== draft.updated_at) return null;
  if (failure.isRefused) return 'refused';
  return failure.at >= since ? 'tried' : null;
};
/** Whether the newest try to send this file failed. Its draft is safe in this browser and is sent later. */
export const isUploadFailing = (draft: DraftKey): boolean => failures.has(keyOf(draft));
/** Whether the draft of this file waits for the user's choice, because someone else saved first. */
export const isUploadConflicted = (draft: DraftKey): boolean => conflicts.has(keyOf(draft));

/** How often drafts that the server did not take are sent again (BUG-200). */
const RETRY_MS = 30_000;
type RetryDrafts = (since: number) => Promise<void>;
/** The page and every split-view pane. They share one timer, so a draft is sent once per round, also after its pane was closed. */
const editors = new Set<RetryDrafts>();
let retryTimer: ReturnType<typeof setTimeout> | null = null;

const stopRetryTimer = () => {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
};

export function addRetryingEditor(retry: RetryDrafts): () => void {
  editors.add(retry);
  return () => {
    editors.delete(retry);
    if (editors.size === 0) stopRetryTimer();
  };
}

/** Starts the retries that wait for their time now, if there are any. */
export async function retryUploadsNow(): Promise<void> {
  if (!retryTimer) return;
  stopRetryTimer();
  const since = Date.now();
  for (const retry of [...editors]) await retry(since);
}

export function retryUploadsLater(): void {
  stopRetryTimer();
  if (editors.size > 0) retryTimer = setTimeout(() => { void retryUploadsNow(); }, RETRY_MS);
}

const BROWSER_KEY = 'erd-builder-browser-id';
let browserId = '';

/** A random name for this browser. It lasts as long as the drafts do; without storage, as long as the tab. */
function readBrowserId(): string {
  try {
    const stored = localStorage.getItem(BROWSER_KEY);
    if (stored) return stored;
  } catch { /* the name in this tab still works */ }
  browserId ||= Array.from(crypto.getRandomValues(new Uint32Array(4)), part => part.toString(36)).join('');
  try { localStorage.setItem(BROWSER_KEY, browserId); } catch { /* as above */ }
  return browserId;
}

/**
 * Names an upload, so the server knows it again when its answer got lost and the draft is sent once more, edited or not
 * (BUG-208). Drafts of one series continue each other, and `at` says which of them is newer. See `server/lib/last-save.ts`.
 */
export const uploadId = (draft: Draft) => ({ series: `${readBrowserId()}-${draftChain(draft)}`, at: draft.updated_at });

const STORAGE_KEY = 'erd-builder-uploaded-drafts';
interface UploadedDraft { chain: number; updatedAt: number; version: number | null }
/** Null until this tab has read what an earlier page or another tab left. */
let uploaded: Map<string, UploadedDraft> | null = null;

function readUploaded(): Map<string, UploadedDraft> {
  if (uploaded) return uploaded;
  try {
    uploaded = new Map(Object.entries(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')));
  } catch {
    uploaded = new Map();
  }
  return uploaded;
}

function writeUploaded(): void {
  try {
    if (readUploaded().size) localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(readUploaded())));
    else localStorage.removeItem(STORAGE_KEY);
  } catch { /* the copy in this tab still works */ }
}

/**
 * The server took this draft, but the browser could not write that down, for example because its storage is full. Without
 * this note the draft would be sent again as based on the version before it, and the server would call the user's own
 * upload someone else's change (BUG-200).
 */
export function noteUnmarkedUpload(draft: Draft, version: number | null): void {
  readUploaded().set(keyOf(draft), { chain: draftChain(draft), updatedAt: draft.updated_at, version });
  writeUploaded();
}

/** The upload that this draft is, or was edited on top of; null when the draft itself says everything. */
export function unmarkedUpload(draft: Draft): { version: number | null; isUnchanged: boolean } | null {
  const upload = readUploaded().get(keyOf(draft));
  if (!upload || upload.chain !== draftChain(draft)) return null;
  return { version: upload.version, isUnchanged: upload.updatedAt === draft.updated_at };
}

/** The draft is on the server and the browser knows it. */
export function noteFinishedUpload(draft: Draft): void {
  failures.delete(keyOf(draft));
  conflicts.delete(keyOf(draft));
  draftSignal.emit();
  if (readUploaded().delete(keyOf(draft))) writeUploaded();
}
