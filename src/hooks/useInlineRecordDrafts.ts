import { useCallback, useState } from 'react';
import { toast } from 'sonner';
import { createColumnHelpers, draftValue, isDefaultValue, submitValue } from '@/components/db-connect/data-viewer-utils';

type Draft = { rowKey: string; column: string; key: Record<string, any>; value: any };

type Args = {
  activeTable: string | null;
  columnHelpers: ReturnType<typeof createColumnHelpers>;
  primaryKeyColumns: string[];
  updateRecords: (table: string, updates: { key: Record<string, any>; values: Record<string, any>; defaults?: string[] }[]) => Promise<any>;
};

export function useInlineRecordDrafts({ activeTable, columnHelpers, primaryKeyColumns, updateRecords }: Args) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const count = Object.keys(drafts).length;

  const draftCell = useCallback((row: Record<string, any>, column: string, value: any) => {
    if (primaryKeyColumns.length === 0 || columnHelpers.isReadOnlyColumn(column)) return;
    const rowKey = JSON.stringify(primaryKeyColumns.map(col => row[col]));
    const key = Object.fromEntries(primaryKeyColumns.map(col => [col, row[col]]));
    const id = `${rowKey}:${column}`;
    // Opening the editor (or typing back the original) is not a change: no draft, no leave warning, no NULL -> '' write.
    if (value !== null && value === draftValue(column, row[column], columnHelpers)) {
      setDrafts(prev => { if (!(id in prev)) return prev; const { [id]: _removed, ...rest } = prev; return rest; });
      return;
    }
    setDrafts(prev => ({ ...prev, [id]: { rowKey, column, key, value } }));
  }, [columnHelpers, primaryKeyColumns]);

  /** Writes the changed cells to the database. It throws when the database refuses them. */
  const store = useCallback(async () => {
    if (!activeTable || count === 0) return;
    const grouped = new Map<string, { key: Record<string, any>; values: Record<string, any>; defaults: string[] }>();
    Object.values(drafts).forEach(draft => {
      const entry = grouped.get(draft.rowKey) || { key: draft.key, values: {}, defaults: [] };
      if (isDefaultValue(draft.value)) entry.defaults.push(draft.column);
      else entry.values[draft.column] = draft.value === null ? null : submitValue(draft.column, draft.value, columnHelpers);
      grouped.set(draft.rowKey, entry);
    });
    await updateRecords(activeTable, [...grouped.values()].map(({ defaults, ...entry }) => defaults.length ? { ...entry, defaults } : entry));
    setDrafts({});
    toast.success(`${count} cell${count === 1 ? '' : 's'} updated`);
  }, [activeTable, columnHelpers, count, drafts, updateRecords]);

  const save = useCallback(() => store().catch((err: any) => { toast.error(err.message || 'Failed to update records'); }), [store]);

  const clear = useCallback(() => setDrafts({}), []);

  return { clear, count, draftCell, drafts, save, store };
}
