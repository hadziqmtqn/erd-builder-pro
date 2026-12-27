export type Column = {
  name: string;
  type: string;
  nullable: boolean;
  primary?: boolean;
  /** The key of the index that ->unique() makes. */
  unique?: string;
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

/**
 * The name a migration drops an index or foreign key by: its own, or the one Laravel makes from the table and columns.
 * The database keeps that name when the table or a column is renamed later, so it is stored and not made again.
 */
export function keyName(table: string, columns: string[], type: 'index' | 'unique' | 'foreign', name = '') {
  return (name || `${table}_${columns.join('_')}_${type}`.replace(/[-.]/g, '_')).toLowerCase();
}

export function dropIndex(table: Table, key: string) {
  table.indexes = table.indexes.filter(index => index.key !== key);
  for (const column of table.columns) if (column.unique === key) column.unique = undefined;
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

export function renameColumn(tables: Map<string, Table>, table: Table, from: string, to: string) {
  const renamed = (name: string) => name === from ? to : name;
  for (const column of table.columns) column.name = renamed(column.name);
  for (const index of table.indexes) index.columns = index.columns.map(renamed);
  for (const relation of table.relations) relation.column = renamed(relation.column);
  for (const { relations } of tables.values()) {
    for (const relation of relations) if (relation.targetTable === table.name) relation.targetColumn = renamed(relation.targetColumn);
  }
}

/**
 * Leaves out each index and foreign key on a column or table the reader does not know, such as a column added with
 * DB::statement(), and each table without a known column. In the DBML text, one of them makes the whole schema unreadable.
 */
export function leaveOutUnknown(tables: Map<string, Table>): string[] {
  const warnings: string[] = [];
  for (const [key, table] of tables) {
    if (table.columns.length) continue;
    tables.delete(key);
    warnings.push(`${table.name}: the table was left out because none of its columns is known`);
  }
  const byName = new Map([...tables.values()].map(table => [table.name, table]));
  const has = (table: Table, name: string) => table.columns.some(column => column.name === name);
  for (const table of tables.values()) {
    table.indexes = table.indexes.filter(({ columns }) => {
      const unknown = columns.find(name => !has(table, name));
      if (unknown) warnings.push(`${table.name}: index (${columns.join(', ')}) was left out because of the unknown column "${unknown}"`);
      return !unknown;
    });
    table.relations = table.relations.filter(({ column, targetTable, targetColumn }) => {
      const target = byName.get(targetTable);
      const unknown = !has(table, column) ? `column "${column}"`
        : !target ? `table "${targetTable}"`
        : !has(target, targetColumn) ? `column "${targetTable}.${targetColumn}"`
        : '';
      if (unknown) warnings.push(`${table.name}: foreign key (${column}) was left out because of the unknown ${unknown}`);
      return !unknown;
    });
  }
  return warnings;
}
