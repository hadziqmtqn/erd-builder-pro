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

/** Forgets everything, so each file is read from IndexedDB again. */
export function forgetDraftStates(): void {
  unsent.clear();
  draftSignal.emit();
}
