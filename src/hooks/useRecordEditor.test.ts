import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { toast } from 'sonner';
import { createColumnHelpers } from '@/components/db-connect/data-viewer-utils';
import { run, step } from '@/lib/testing-react';
import { useRecordEditor } from './useRecordEditor';

const ROW = { id: 1, name: 'Ana' };
const records = { columns: ['id', 'name'], rows: [ROW] };
const columnHelpers = createColumnHelpers(new Map());
const updateRecord = vi.fn(async () => ({}));

/** A row with a changed name, in a table with this key. */
async function changedRow(primaryKeyColumns: string[]) {
  const editor = await run(() => useRecordEditor({ activeTable: 'people', columnHelpers, createRecord: vi.fn(), deleteRecord: vi.fn(), primaryKeyColumns, records, updateRecord }));
  await step(() => editor.result.current.selectRow(ROW));
  await step(() => editor.result.current.setDraftRow({ id: '1', name: 'Ani' }));
  return editor;
}
afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe('ERD-014.2 saving a changed row', () => {
  it('without a primary key it says that the row cannot be saved, so the question before leaving stays', async () => {
    const { result } = await changedRow([]);
    await expect(result.current.storeOpenRecord()).rejects.toThrow('no primary key');
    expect(updateRecord).not.toHaveBeenCalled();
    await step(() => result.current.submitRecord());
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('no primary key'));
  });

  it('with a primary key it writes the change', async () => {
    const { result } = await changedRow(['id']);
    await step(() => result.current.storeOpenRecord());
    expect(updateRecord).toHaveBeenCalledWith('people', { id: 1 }, { name: 'Ani' });
  });
});
