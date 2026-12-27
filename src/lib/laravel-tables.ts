import { canRelateTypes } from './relation-types.js';

export type Column = {
  name: string;
  /** The DBML type with its length, or ENUM for a column with `values`. */
  type: string;
  values?: string[];
  nullable: boolean;
  primary?: boolean;
  /** The key of the index that ->unique() makes. */
  unique?: string;
  /** The default as DBML writes it. */
  defaultValue?: string;
  comment?: string;
};

export type Relation = {
  key: string;
  column: string;
  targetTable: string;
  targetColumn: string;
  onDelete?: string;
  onUpdate?: string;
};

export type Index = { key: string; columns: string[]; unique: boolean; name?: string };

/** A table as the migrations read so far leave it. */
export type Table = { name: string; columns: Column[]; relations: Relation[]; indexes: Index[] };

/** The tables by their name in lower case. */
export type Tables = Map<string, Table>;

/** The tables that a migration is read into, and what has to be said about it. */
export interface Reading {
  tables: Tables;
  warn(message: string): void;
  /** For a value that only running the migration can tell, such as `default of users.role`. One warning names them all. */
  leaveOut(value: string): void;
}

export const cloneTables = (tables: Tables): Tables => new Map(JSON.parse(JSON.stringify([...tables])));

export const findColumn = (table: Table | undefined, name: string) => table?.columns.find(column => column.name === name);

/**
 * The name a migration drops an index or foreign key by: its own, or the one Laravel makes from the table and columns.
 * The database keeps that name when the table or a column is renamed later, so it is stored and not made again.
 */
export function keyName(table: string, columns: string[], type: 'index' | 'unique' | 'foreign', name = '') {
  return (name || `${table}_${columns.join('_')}_${type}`.replace(/[-.]/g, '_')).toLowerCase();
}

export function addColumn(table: Table, column: Column) {
  const index = table.columns.findIndex(item => item.name.toLowerCase() === column.name.toLowerCase());
  if (index >= 0) table.columns[index] = { ...table.columns[index], ...column };
  else table.columns.push(column);
}

export function addIndex(table: Table, columns: string[], type: 'index' | 'unique', name = '') {
  const key = keyName(table.name, columns, type, name);
  table.indexes = table.indexes.filter(index => index.key !== key);
  table.indexes.push({ key, columns, unique: type === 'unique', name: name || undefined });
}

export function dropIndex(table: Table, key: string) {
  table.indexes = table.indexes.filter(index => index.key !== key);
  for (const column of table.columns) if (column.unique === key) column.unique = undefined;
}

export function renameIndex(table: Table, from: string, to: string) {
  const key = from.toLowerCase();
  for (const column of table.columns) if (column.unique === key) column.unique = to.toLowerCase();
  for (const index of table.indexes) if (index.key === key) Object.assign(index, { key: to.toLowerCase(), name: to });
}

export function dropForeign(table: Table, key: string) {
  table.relations = table.relations.filter(relation => relation.key !== key);
}

/** An index on a dropped column goes as a whole, as in PostgreSQL: on the columns that are left it would be another rule. */
export function dropColumns(table: Table, names: string[]) {
  table.columns = table.columns.filter(column => !names.includes(column.name));
  table.relations = table.relations.filter(relation => !names.includes(relation.column));
  table.indexes = table.indexes.filter(index => !index.columns.some(name => names.includes(name)));
}

export function renameColumn(tables: Tables, table: Table, from: string, to: string) {
  const renamed = (name: string) => name === from ? to : name;
  for (const column of table.columns) column.name = renamed(column.name);
  for (const index of table.indexes) index.columns = index.columns.map(renamed);
  for (const relation of table.relations) relation.column = renamed(relation.column);
  for (const { relations } of tables.values()) {
    for (const relation of relations) if (relation.targetTable === table.name) relation.targetColumn = renamed(relation.targetColumn);
  }
}

export function renameTable(tables: Tables, table: Table, to: string) {
  const from = table.name;
  tables.delete(from.toLowerCase());
  table.name = to;
  tables.set(to.toLowerCase(), table);
  for (const { relations } of tables.values()) {
    for (const relation of relations) if (relation.targetTable === from) relation.targetTable = to;
  }
}

const typeOf = (column: Column) => column.type.replace(/\(.*/, '');

/** Why DBML cannot read a foreign key: it needs both columns, with types that can be linked. */
function problemOf(byName: Map<string, Table>, table: Table, { column, targetTable, targetColumn }: Relation): string {
  const from = findColumn(table, column);
  const to = findColumn(byName.get(targetTable), targetColumn);
  if (!from) return `because of the unknown column "${column}"`;
  if (!to) return `because of the unknown ${byName.has(targetTable) ? `column "${targetTable}.${targetColumn}"` : `table "${targetTable}"`}`;
  if (canRelateTypes(from.type, to.type)) return '';
  return `because its type ${typeOf(from)} differs from "${targetTable}.${targetColumn}" (${typeOf(to)})`;
}

/**
 * Leaves out each index and foreign key that DBML cannot read, such as one on a column that was added with DB::statement(),
 * and each table without a known column. In the DBML text, one of them makes the whole schema unreadable.
 */
export function leaveOutUnknown(tables: Tables): string[] {
  const warnings: string[] = [];
  for (const [key, table] of tables) {
    if (table.columns.length) continue;
    tables.delete(key);
    warnings.push(`${table.name}: the table was left out because none of its columns is known`);
  }
  const byName = new Map([...tables.values()].map(table => [table.name, table]));
  for (const table of tables.values()) {
    table.indexes = table.indexes.filter(({ columns }) => {
      const unknown = columns.find(name => !findColumn(table, name));
      if (unknown) warnings.push(`${table.name}: index (${columns.join(', ')}) was left out because of the unknown column "${unknown}"`);
      return !unknown;
    });
    table.relations = table.relations.filter(relation => {
      const problem = problemOf(byName, table, relation);
      if (problem) warnings.push(`${table.name}: foreign key (${relation.column}) was left out ${problem}`);
      return !problem;
    });
  }
  return warnings;
}
