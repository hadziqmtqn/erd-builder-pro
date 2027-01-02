import { createContext, useContext, useSyncExternalStore } from 'react';

/**
 * What a table on the canvas asks the ERD of its own pane to do (ERD-004). Give it one object that only changes with
 * `isLinking`, so that opening the editor does not render every table again.
 */
export interface ERDTableActions { edit: (id: string) => void; duplicate: (id: string) => void; /** A click on a table picks it for a relationship. */ isLinking: boolean }
export const ERDTableActionsContext = createContext<ERDTableActions | null>(null);
export const useERDTableActions = () => useContext(ERDTableActionsContext);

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
/** The ids of the columns of this table that the panel is about. In a DB Client diagram an id may contain spaces. */
export function useActiveColumns(tableId: string, columns: { id: string }[]): string[] {
  const active = useContext(ActiveColumnsContext);
  // As text, so that React sees when nothing changed for this table.
  const read = () => JSON.stringify(active ? columns.filter(({ id }) => active.has(tableId, id)).map(({ id }) => id) : []);
  return JSON.parse(useSyncExternalStore(active?.subscribe ?? NOTHING_TO_FOLLOW, read, read));
}
