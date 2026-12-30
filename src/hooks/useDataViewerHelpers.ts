export interface RecordsResult {
  columns: string[];
  rows: Record<string, any>[];
  total: number;
  page: number;
  pageSize: number;
  tableInfo?: {
    dataSize: number | null;
    indexSize: number | null;
    totalSize: number | null;
  };
}

export interface OpenTableTab {
  name: string;
  pinned: boolean;
}

export interface RecordFilter {
  id: string;
  enabled: boolean;
  column: string;
  operator: string;
  value: string;
  value2?: string;
}

export interface RecordSort {
  column: string;
  direction: 'asc' | 'desc';
}

export const DATA_VIEWER_STORAGE_PREFIX = 'erd-production-db-tabs:';

// ponytail: bounded in-memory cache stays fresh until Refresh/mutation; add TTL only if external changes must appear automatically.
const recordCaches = new Map<number, Map<string, RecordsResult>>();
const schemaCaches = new Map<number, any>();

export function getRecordCache(connectionId: number) {
  let cache = recordCaches.get(connectionId);
  if (!cache) {
    cache = new Map();
    recordCaches.set(connectionId, cache);
    if (recordCaches.size > 5) recordCaches.delete(recordCaches.keys().next().value!);
  }
  return cache;
}

export const getSchemaCache = (connectionId: number) => schemaCaches.get(connectionId);
export const setSchemaCache = (connectionId: number, schema: any) => {
  schemaCaches.set(connectionId, schema);
  if (schemaCaches.size > 5) schemaCaches.delete(schemaCaches.keys().next().value!);
};
export const clearSchemaCache = (connectionId: number) => schemaCaches.delete(connectionId);

/** Drops everything read from databases that now point to another file, or a DB Client goes on showing the old one (BUG-224). */
export function forgetDatabases(connectionIds: number[]) {
  for (const id of connectionIds) {
    recordCaches.delete(id);
    schemaCaches.delete(id);
  }
}

export const makeRecordFilter = (column = ''): RecordFilter => ({
  id: crypto.randomUUID(),
  enabled: true,
  column,
  operator: 'CONTAINS',
  value: '',
  value2: '',
});
