import { cellText } from '@/lib/db-cell';
import { quoteName } from '@/lib/db-row-export';

export const RECORD_FILTER_OPERATORS = [
  '=', '!=', '<>', '>', '>=', '<', '<=',
  'LIKE', 'NOT LIKE', 'CONTAINS', 'NOT CONTAINS',
  'IN', 'NOT IN', 'BETWEEN', 'NOT BETWEEN',
  'IS', 'IS NOT',
];

export function formatBytes(value: number | null | undefined) {
  if (value === null || value === undefined) return 'Unavailable';
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = value / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(size >= 10 ? 1 : 2)} ${units[unit]}`;
}

// Draft value meaning "reset this cell with the SQL DEFAULT keyword". Not a string, so it can never be mistaken
// for typed text, and it is sent to the server as a separate `defaults` list instead of inside `values`.
export const DEFAULT_VALUE = Object.freeze({ sqlDefault: true });
export const isDefaultValue = (value: unknown): value is typeof DEFAULT_VALUE => value === DEFAULT_VALUE;

// table_name can be a schema-qualified key for PostgreSQL non-public schemas; SQL must quote schema and name separately.
export function quoteTableName(dbType: string | null, table: { table_name: string; table_schema?: string; base_name?: string }) {
  return table.base_name && table.table_schema && table.base_name !== table.table_name
    ? `${quoteName(dbType, table.table_schema)}.${quoteName(dbType, table.base_name)}`
    : quoteName(dbType, table.table_name);
}

// Around the tables of a SQL export. They are in the order of the sidebar, so one can come before the table its foreign
// key points to: a MySQL file turns those checks off while it runs, as mysqldump does.
export function sqlExportFrame(dbType: string | null) {
  return dbType === 'mysql'
    ? { start: 'SET FOREIGN_KEY_CHECKS=0;\n\n', end: '\nSET FOREIGN_KEY_CHECKS=1;\n' }
    : { start: '', end: '' };
}

export function formatRawCellValue(value: any) {
  return value === null ? 'NULL' : cellText(value);
}

export function parseEnumValues(value: any) {
  if (Array.isArray(value)) return value.map(String);
  const match = String(value || '').match(/^(?:enum|set)\((.*)\)$/i);
  if (!match) return [];
  return [...match[1].matchAll(/'((?:''|[^'])*)'/g)].map(item => item[1].replace(/''/g, "'"));
}

export function createColumnHelpers(columnByName: Map<string, any>) {
  const columnMeta = (column: string) => columnByName.get(column) as any;
  const columnType = (column: string) => String(columnMeta(column)?.type || '').toLowerCase();
  const columnFullType = (column: string) => String(columnMeta(column)?.full_type || columnMeta(column)?.enum_values || '').toLowerCase();
  const isBooleanColumn = (column: string) => /bool/.test(columnType(column)) || /^tinyint\(1\)/.test(columnFullType(column));
  const isNumericColumn = (column: string) => !isBooleanColumn(column) && /int|decimal|numeric|float|double|real|serial|money/.test(columnType(column)) && !/interval|point|range/.test(columnType(column));
  const isDateColumn = (column: string) => /date/.test(columnType(column)) && !/time/.test(columnType(column));
  const isDateTimeColumn = (column: string) => /timestamp|datetime/.test(columnType(column));
  // MySQL only: bytes are shown as 0x…, so that is also how they are typed. PostgreSQL has its own text for them.
  const isBinaryColumn = (column: string) => /blob|binary|^bit$|vector/.test(columnType(column));
  const isLongColumn = (column: string) => /text|json|xml/.test(columnType(column));
  const enumValues = (column: string) => parseEnumValues(columnMeta(column)?.enum_values);
  const isEnumColumn = (column: string) => enumValues(column).length > 0;
  const isReadOnlyColumn = (column: string, allowPrimaryKey = false) => {
    const meta = columnMeta(column);
    return Boolean((meta?.is_pk && !allowPrimaryKey) || meta?.is_generated);
  };
  const isInsertableColumn = (column: string) => {
    const meta = columnMeta(column);
    const extra = String(meta?.extra || '').toLowerCase();
    const columnDefault = String(meta?.column_default || '').toLowerCase();
    return !meta?.is_generated && !(meta?.is_pk && (extra.includes('auto_increment') || columnDefault.includes('nextval') || columnDefault.includes('autoincrement')));
  };

  return {
    columnType,
    isBinaryColumn,
    isBooleanColumn,
    isNumericColumn,
    isDateColumn,
    isDateTimeColumn,
    isLongColumn,
    enumValues,
    isEnumColumn,
    isInsertableColumn,
    isReadOnlyColumn,
  };
}

export function datePart(value: any) {
  return String(value || '').split(/[T ]/)[0] || '';
}

export function timePart(value: any) {
  const match = String(value || '').match(/[T ](\d{2}:\d{2}(?::\d{2})?)/);
  return match?.[1].length === 5 ? `${match[1]}:00` : match?.[1] || '00:00:00';
}

// The date and time fields show no fraction of a second and no time zone, so a change in one of them keeps the rest.
// Only the BC of an old PostgreSQL date goes when another date is picked, because it belongs to the date.
export function replaceDatePart(value: any, date: string) {
  const [, rest] = String(value || '').match(/[T ](\d.*?)(?: BC)?$/) || [];
  return `${date} ${rest || '00:00:00'}`;
}

export function replaceTimePart(value: any, time: string, newDate: string) {
  const [, rest = ''] = String(value || '').match(/[T ]\d{2}:\d{2}(?::\d{2})?(.*)$/) || [];
  return `${datePart(value) || newDate} ${time}${rest}`;
}

export function draftValue(column: string, value: any, helpers: ReturnType<typeof createColumnHelpers>) {
  if (helpers.isBooleanColumn(column)) {
    if (value === null || value === undefined || value === '') return '';
    return value === true || value === 1 || value === '1' ? '1' : '0';
  }
  return cellText(value);
}

export function submitValue(column: string, value: any, helpers: ReturnType<typeof createColumnHelpers>) {
  if (helpers.isBooleanColumn(column)) return value === '' ? null : Number(value);
  if (helpers.isDateTimeColumn(column)) return String(value || '').replace('T', ' ');
  if (helpers.isDateColumn(column)) return String(value || '').trim();
  if (helpers.isNumericColumn(column) && value !== '') {
    // Keep exact integer/decimal text; Number() would round BIGINT and high-precision DECIMAL.
    // Text that is no number, such as NaN, is sent as it is and refused: as a number it would be saved as NULL.
    return /float|double|real|money/.test(helpers.columnType(column)) && Number.isFinite(Number(value)) ? Number(value) : String(value).trim();
  }
  if (helpers.isBinaryColumn(column) && /^0x(?:[0-9a-f]{2})*$/i.test(value)) return { hex: value.slice(2).toLowerCase() };
  return value;
}

export function parseDraftDate(value: any) {
  const [dateText] = String(value || '').split(/[T ]/);
  const [year, month, day] = dateText.split('-').map(Number);
  if (!year || !month || !day) return undefined;
  return new Date(year, month - 1, day);
}

export function formatDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export type ColumnWidths = Record<string, Record<string, number>>;

const columnWidthsKey = (connectionId: number) => `erd-db-column-widths:${connectionId}`;

// Widths are a per-device view preference, so they live in localStorage (per connection) and never reach the server.
export function loadColumnWidths(connectionId: number, storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): ColumnWidths {
  try {
    const parsed = JSON.parse(storage?.getItem(columnWidthsKey(connectionId)) || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: ColumnWidths = {};
    for (const [table, columns] of Object.entries<any>(parsed)) {
      if (!columns || typeof columns !== 'object') continue;
      result[table] = Object.fromEntries(Object.entries(columns).filter(([, width]) => typeof width === 'number' && Number.isFinite(width)) as [string, number][]);
    }
    return result;
  } catch {
    return {};
  }
}

export function saveColumnWidths(connectionId: number, widths: ColumnWidths, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage) {
  try { storage?.setItem(columnWidthsKey(connectionId), JSON.stringify(widths)); } catch { /* storage full or blocked: widths stay in memory only */ }
}
