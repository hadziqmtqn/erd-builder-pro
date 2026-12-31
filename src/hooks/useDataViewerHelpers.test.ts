import { expect, it } from 'vitest';
import { forgetDatabases, getRecordCache, getSchemaCache, setSchemaCache } from './useDataViewerHelpers';

it('forgets only the databases that moved to another file (BUG-224)', () => {
  for (const id of [1, 2]) {
    setSchemaCache(id, { schema: [] });
    getRecordCache(id).set('rows', { columns: [], rows: [], total: 0, page: 1, pageSize: 50 });
  }
  forgetDatabases([1]);
  expect([getSchemaCache(1), getRecordCache(1).size]).toEqual([undefined, 0]);
  expect([getSchemaCache(2), getRecordCache(2).size]).toEqual([{ schema: [] }, 1]);
});
