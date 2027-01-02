import { ChangeSignal } from './change-signal';

type Id = string | number;
const keyOf = (owner: string, type: string, id: Id) => `${owner}:${type}:${id}`;

/**
 * Whether the draft of a file still has to go to the server, known without waiting for IndexedDB. The save status of a file
 * reads it, so a save that has just begun already counts and "Saved" is never shown too early.
 */
const unsent = new Map<string, boolean>();

/** Changes with every draft that is written, sent or dropped, and with every upload that fails. */
export const draftSignal = new ChangeSignal();

export function noteDraftState(owner: string, type: string, id: Id, isUnsent: boolean): void {
  const key = keyOf(owner, type, id);
  if (unsent.get(key) === isUnsent) return;
  unsent.set(key, isUnsent);
  draftSignal.emit();
}

/** Undefined until the draft of this file was read or written once. */
export const isDraftUnsent = (owner: string, type: string, id: Id): boolean | undefined => unsent.get(keyOf(owner, type, id));

/** Writes to IndexedDB that still run, and the number of the last one, by file. */
const running = new Map<string, number>();
const writes = new Map<string, number>();

/** Call it before a draft is written, and the function that it returns when the write has ended. */
export function beginDraftWrite(owner: string, type: string, id: Id): () => void {
  const key = keyOf(owner, type, id);
  writes.set(key, (writes.get(key) ?? 0) + 1);
  running.set(key, (running.get(key) ?? 0) + 1);
  return () => {
    const left = running.get(key)! - 1;
    if (left) running.set(key, left);
    else running.delete(key);
  };
}

/**
 * Call it before a stored draft is changed or deleted, and the function that it returns to note the result. An edit that was
 * saved since then knows better, so the result is left out.
 */
export function resultOfDraft(owner: string, type: string, id: Id): (isUnsent: boolean) => void {
  const key = keyOf(owner, type, id);
  const write = writes.get(key);
  return isUnsent => { if (writes.get(key) === write) noteDraftState(owner, type, id, isUnsent); };
}

/**
 * Every tab of this browser sends the drafts of all of them, but tells only itself. Call it before the pending drafts are
 * read, and the function that it returns with what was read: a file that is not among them any more was sent by another
 * tab. A file with a write since then keeps its state, because the read may have missed that draft.
 */
export function noticeSentDrafts(owner: string): (pending: { type: string; id: Id }[]) => void {
  const waiting = [...unsent.keys()].filter(key => unsent.get(key) && key.startsWith(`${owner}:`) && !running.has(key)).map(key => [key, writes.get(key)] as const);
  return pending => {
    const left = new Set(pending.map(({ type, id }) => keyOf(owner, type, id)));
    const sent = waiting.filter(([key, write]) => !left.has(key) && unsent.get(key) && writes.get(key) === write);
    sent.forEach(([key]) => unsent.set(key, false));
    if (sent.length) draftSignal.emit();
  };
}

/** Forgets everything, so each file is read from IndexedDB again. */
export function forgetDraftStates(): void {
  unsent.clear();
  draftSignal.emit();
}
