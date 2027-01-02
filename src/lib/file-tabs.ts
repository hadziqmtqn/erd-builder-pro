/** Between two tabs, in px. */
export const TAB_GAP = 2;
const MOUSE = { min: 140, tight: 124, max: 190 };
const TOUCH = { min: 160, tight: 160, max: 200 };
/** A bar keeps this many tabs as long as they stay readable. */
const WANTED_TABS = 5;
/** Open files always have a tab, also in a window where not even one fits. */
const LAST_RESORT = 96;

export interface TabFile { key: string; updatedAt?: string }

const countAt = (room: number, width: number) => Math.max(0, Math.floor((room + TAB_GAP) / (width + TAB_GAP)));

/** How many tabs of an equal width fit side by side in `room` px. */
export function tabsThatFit(room: number, isTouch: boolean): number {
  const size = isTouch ? TOUCH : MOUSE;
  return Math.max(countAt(room, size.min), Math.min(WANTED_TABS, countAt(room, size.tight)));
}

const time = (file: TabFile) => new Date(file.updatedAt ?? 0).getTime() || 0;

/**
 * Divides the files of a Project over the tab bar and the list beside it. The bar has the open files and the ones that
 * were used last, in the order of `files`, which never changes; the list has the others, the last used first.
 */
export function arrangeTabs<T extends TabFile>(files: readonly T[], { open, recent, room, isTouch }: { open: readonly string[]; recent: readonly string[]; room: number; isTouch: boolean }) {
  const byKey = new Map(files.map(file => [file.key, file]));
  const changedLast = [...files].sort((a, b) => time(b) - time(a)).map(file => file.key);
  const ranked = [...new Set([...open, ...recent, ...changedLast])].flatMap(key => byKey.get(key) ?? []);
  const fitting = tabsThatFit(room, isTouch);
  const openCount = open.filter(key => byKey.has(key)).length;
  const count = files.length <= fitting ? files.length : Math.min(files.length, Math.max(openCount, fitting, 1));
  const inBar = new Set(ranked.slice(0, count).map(file => file.key));
  const width = count ? Math.max(LAST_RESORT, Math.min((isTouch ? TOUCH : MOUSE).max, Math.floor((room + TAB_GAP) / count) - TAB_GAP)) : 0;
  return { shown: files.filter(file => inBar.has(file.key)), rest: ranked.slice(count), ranked, width };
}

/** Why a file cannot open in split view yet, or null when it can (ERD-007.4). */
export function splitBlockedReason(narrow: boolean, alone: boolean) {
  if (narrow) return 'Split view needs a wider window, at least 1024 pixels';
  if (alone) return 'Split view needs at least 2 files in this Project';
  return null;
}
