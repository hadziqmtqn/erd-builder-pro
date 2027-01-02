import { useSyncExternalStore } from 'react';
import { ChangeSignal } from './change-signal';

const STORAGE_KEY = 'recent-files';
/** More than any tab bar can show. */
const LIMIT = 40;
const signal = new ChangeSignal();
const NONE: readonly string[] = [];
let recent: readonly string[] | null = null;

/** Kept for this browser tab only. It holds the type and the identifier of a file, never its name. */
function load(): readonly string[] {
  if (recent) return recent;
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '[]');
    recent = Array.isArray(stored) ? stored.filter(key => typeof key === 'string').slice(0, LIMIT) : NONE;
  } catch { recent = NONE; }
  return recent;
}

/** `key` is the one of `paneKey`. The tab bar keeps the files that were used last. */
export function markFileUsed(key: string): void {
  const before = load();
  if (before[0] === key) return;
  recent = [key, ...before.filter(other => other !== key)].slice(0, LIMIT);
  try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(recent)); } catch { /* A full storage only costs the order after a reload. */ }
  signal.emit();
}

export const useRecentFiles = (): readonly string[] => useSyncExternalStore(signal.subscribe, load, () => NONE);
