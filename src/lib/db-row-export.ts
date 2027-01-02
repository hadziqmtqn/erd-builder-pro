import { cellJson, cellText } from './db-cell.js';

type Row = Record<string, any>;
type TableColumns = { columns?: { name: string; is_generated?: boolean; extra?: string | null; generated_sql?: string | null }[] };
/** A foreign key as its own statement. `ref_table` is the `table_name` of the parent, `ref_columns` are the columns it points to. */
export type ForeignKeySql = { ref_table: string; ref_columns: string[]; sql: string };

export const quoteName = (dbType: string | null, name: string) =>
  dbType === 'mysql' ? `\`${name.replace(/`/g, '``')}\`` : `"${name.replace(/"/g, '""')}"`;

// MySQL reads a backslash in a string as an escape. The mysql program also stops at a NUL and drops a carriage return.
const MYSQL_ESCAPES: Record<string, string> = { '\\': '\\\\', '\0': '\\0', '\r': '\\r', '\x1a': '\\Z' };

/** The SQL literal that gives the database exactly this value again. */
export function sqlLiteral(dbType: string | null, value: any): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value.hex === 'string') return `X'${value.hex}'`;
  if (typeof value.number === 'string') return value.number;
  const text = cellText(value).replace(/'/g, "''");
  return `'${dbType === 'mysql' ? text.replace(/[\\\0\r\x1a]/g, char => MYSQL_ESCAPES[char]) : text}'`;
}

/**
 * The columns that an INSERT can write: not the generated ones. PostgreSQL marks identity columns as generated too, and
 * those are written. SQLite does not list its generated columns at all.
 */
export function insertColumns(table: TableColumns | undefined, columns: string[]): string[] {
  if (!table?.columns?.length) return columns;
  const writable = new Set(table.columns.filter(column => !column.is_generated || column.extra === 'identity').map(column => column.name));
  return columns.filter(name => writable.has(name));
}

/** What an INSERT needs before VALUES: PostgreSQL refuses an id for a column that is GENERATED ALWAYS AS IDENTITY without it. */
export const identityOverride = (table: TableColumns | undefined, columns: string[]) =>
  table?.columns?.some(column => column.generated_sql === 'GENERATED ALWAYS AS IDENTITY' && columns.includes(column.name)) ? ' OVERRIDING SYSTEM VALUE' : '';

export const insertStatement = (dbType: string | null, quotedTable: string, columns: string[], row: Row, override = '') =>
  `INSERT INTO ${quotedTable} (${columns.map(name => quoteName(dbType, name)).join(', ')})${override} VALUES (${columns.map(name => sqlLiteral(dbType, row[name])).join(', ')});`;

/** The time zone that a SQL export reads MySQL rows in, and that its file sets before it writes them again. */
export const EXPORT_TIME_ZONE = '+00:00';

/**
 * Around the INSERT lines of a table in a file. MySQL reads the same line in another way in another SQL mode: it can
 * take a backslash literally, give an id 0 a new number and refuse the date 0000-00-00. It reads a TIMESTAMP in the
 * time zone of the session, so the file sets the one that its rows were read in, if that is known. The time zone ends
 * with the rows, because the default of a TIMESTAMP in the next CREATE TABLE depends on it. The SQL mode stays until the
 * end of the file: after `sql_mode=DEFAULT`, nobody can know how the server reads a backslash in the rest of it.
 */
export function insertFrame(dbType: string | null, timeZone: string | null) {
  if (dbType !== 'mysql') return { start: '', end: '' };
  return {
    start: `SET sql_mode='STRICT_ALL_TABLES,NO_AUTO_VALUE_ON_ZERO,ALLOW_INVALID_DATES'${timeZone ? `, time_zone='${timeZone}'` : ''};\n`,
    end: timeZone ? 'SET time_zone=DEFAULT;\n' : '',
  };
}

/**
 * The foreign keys of a PostgreSQL file, for its end: a key can point to a later table, and two tables to each other.
 * `tables` are the ones that the file has with all their rows, and `columns` the only ones that those rows have, or null
 * for all: a column that is left out gets other values. A key to anything else would stop the file in an empty
 * database, so it is only there as a comment.
 */
export function foreignKeysSql(keys: ForeignKeySql[], tables: string[], columns: string[] | null = null): string {
  const hasParents = (key: ForeignKeySql) => tables.includes(key.ref_table) && (!columns || key.ref_columns.every(name => columns.includes(name)));
  const added = keys.filter(hasParents).map(key => `${key.sql}\n`);
  // A name can have a line end, which would end the comment.
  const left = keys.filter(key => !hasParents(key)).map(key => `-- ${key.sql.replace(/[\r\n]+/g, ' ')}\n`);
  if (left.length) left.unshift('-- Foreign keys that are left out, because this file does not have all the values they point to:\n');
  return [...added, ...left].map((line, index) => index ? line : `\n${line}`).join('');
}

/** One row of a JSON export, a column on each line, indented to sit inside the array around it. */
export function jsonRow(columns: string[], row: Row, pad: string): string {
  const fields = columns.filter(name => row[name] !== undefined).map(name => `${pad}  ${JSON.stringify(name)}: ${cellJson(row[name])}`);
  return fields.length ? `${pad}{\n${fields.join(',\n')}\n${pad}}` : `${pad}{}`;
}

export function csvCell(value: any, delimiter: string, decimal: string): string {
  const isNumber = typeof value === 'number' || typeof value?.number === 'string';
  const text = decimal === ',' && isNumber ? cellText(value).replace('.', ',') : cellText(value);
  return /["\n\r]/.test(text) || text.includes(delimiter) ? `"${text.replace(/"/g, '""')}"` : text;
}
