import { useSyncExternalStore } from 'react';
import { ChangeSignal } from './change-signal';

const signal = new ChangeSignal();
const trashed = new Set<string>();
let version = 0;
const change = () => { version += 1; signal.emit(); };

/** A list that was loaded before still has a file that has moved to the Trash since. `key` is the one of `paneKey`. */
export function markTrashed(key: string, isTrashed: boolean): void {
  if (isTrashed) trashed.add(key); else trashed.delete(key);
  change();
}

/** Something went to the Trash, came back or was deleted for good: every list loads again and shows what is there. */
export function trashChanged(): void {
  trashed.clear();
  change();
}

export const isTrashed = (key: string): boolean => trashed.has(key);
export const trashVersion = (): number => version;
/** Changes each time a file goes to the Trash or comes back, so a list knows when to load again. */
export const useTrashVersion = (): number => useSyncExternalStore(signal.subscribe, trashVersion, () => 0);
