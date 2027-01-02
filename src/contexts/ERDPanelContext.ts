import { createContext, useContext, useSyncExternalStore } from 'react';

// Opens the table editor of this pane's ERD from a table node (ERD-004). Only the stable function is shared,
// so opening it does not re-render every table node.
export const EditERDTableContext = createContext<((id: string) => void) | null>(null);
export const useEditERDTable = () => useContext(EditERDTableContext);

const keyOf = (tableId: string, columnId: string) => `${tableId}/${columnId}`;

/** The columns that the panel is about: the open one, or both ends of a relationship. Only their tables render again. */
export function createActiveColumns() {
  let keys: ReadonlySet<string> = new Set();
  const listeners = new Set<() => void>();
  return {
    has: (tableId: string, columnId: string) => keys.has(keyOf(tableId, columnId)),
    set(columns: { tableId: string; columnId: string }[]) {
      keys = new Set(columns.map(({ tableId, columnId }) => keyOf(tableId, columnId)));
      listeners.forEach(listener => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
export type ActiveColumns = ReturnType<typeof createActiveColumns>;
export const ActiveColumnsContext = createContext<ActiveColumns | null>(null);

const NOTHING_TO_FOLLOW = () => () => {};
/** The ids of the columns of this table that the panel is about, with a space between them. */
export function useActiveColumns(tableId: string, columns: { id: string }[]): string {
  const active = useContext(ActiveColumnsContext);
  const read = () => active ? columns.filter(({ id }) => active.has(tableId, id)).map(({ id }) => id).join(' ') : '';
  return useSyncExternalStore(active?.subscribe ?? NOTHING_TO_FOLLOW, read, read);
}
