import { useEffect, useRef } from 'react';

const GO_TO_TABLE = 'workspace:go-to-table';
/** `file` is the type and the uid of the file, as in `erd:1234`. `table` is the id of its table, and in a DB Client the name. */
export interface TableTarget { file: string; table: string }

/** Shows a table in the editor that has the file open. Only that editor answers, so in split view the other file stays as it is. */
export function goToTable(target: TableTarget): void {
  window.dispatchEvent(new CustomEvent<TableTarget>(GO_TO_TABLE, { detail: target }));
}

/** For the editor of `file`: `show` selects the table and moves the canvas or the list to it. */
export function useGoToTable(file: string | null, show: (table: string) => void): void {
  const showRef = useRef(show);
  showRef.current = show;
  useEffect(() => {
    if (!file) return;
    const onRequest = (event: Event) => {
      const { detail } = event as CustomEvent<TableTarget>;
      if (detail.file === file) showRef.current(detail.table);
    };
    window.addEventListener(GO_TO_TABLE, onRequest);
    return () => window.removeEventListener(GO_TO_TABLE, onRequest);
  }, [file]);
}
