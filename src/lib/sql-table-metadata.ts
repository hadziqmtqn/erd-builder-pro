import type { Column, Entity } from '../types';
import { replaceQuotedNames } from './sql-lexer';
import { isAutomaticUniqueName } from './sql-metadata';
import { fitTableDetails } from './table-details';

export type SQLDialect = 'mysql' | 'postgresql';

/** The most characters of a utf8mb4 VARCHAR that fit in a MySQL key of 3072 bytes. */
const MYSQL_KEY_LENGTH = 768;
const MYSQL_PREFIX = 255;

export function quoteIdentifier(value: string, dialect: SQLDialect): string {
  const quote = dialect === 'mysql' ? '`' : '"';
  return `${quote}${value.replace(new RegExp(quote, 'g'), `${quote}${quote}`)}${quote}`;
}

/** Writes a text as a MySQL literal. MySQL reads a backslash in it as an escape; PostgreSQL does not. */
export function mysqlText(text: string): string {
  return `'${text.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
}

export function metadataColumns(entity: Entity, columnIds: string[]): string[] {
  return columnIds
    .map(id => entity.columns.find(column => column.id === id)?.name)
    .filter((name): name is string => Boolean(name));
}

function metadataName(name: string | null | undefined, fallback: string): string {
  return (name || fallback).replace(/\s+/g, '_');
}

/** Returns the name, or one with the table in front when the export has used it. `taken` holds the used names in lower case. */
export function freeName(name: string, table: string, taken: Set<string>): string {
  let free = name;
  for (let count = 1; taken.has(free.toLowerCase()); count += 1) free = `${table}_${name}${count > 1 ? `_${count}` : ''}`;
  taken.add(free.toLowerCase());
  return free;
}

/** A unique column whose index has a name of its own is exported as that index: UNIQUE on the column would add a second one. */
export function hasNamedUniqueIndex(entity: Entity, column: Column): boolean {
  return (entity.indexes || []).some(index => index.is_unique && index.column_ids?.length === 1 && index.column_ids[0] === column.id
    && !isAutomaticUniqueName(index.name, entity.name, column.name));
}

/** The prefix MySQL needs to index a column that is too long for a key, or 0. */
export function mysqlKeyPrefix(column: Column): number {
  const type = column.type.toUpperCase();
  // A TINYTEXT holds 255 bytes, which is 63 characters of utf8mb4.
  if (type === 'TINYTEXT') return 63;
  return /(TEXT|BLOB)$/.test(type) || (type === 'VARCHAR' && (column.max_length ?? 0) > MYSQL_KEY_LENGTH) ? MYSQL_PREFIX : 0;
}

/**
 * The checks, keys and indexes of a table, as statements after its CREATE TABLE. PostgreSQL allows an index name once in
 * a schema and MySQL a check name, so `taken` holds the ones the export has used.
 */
export function tableMetadataSQL(entity: Entity, dialect: SQLDialect, taken: Set<string>): string {
  const table = quoteIdentifier(entity.name.toLowerCase(), dialect);
  const statements: string[] = [];
  const { constraints = [], indexes = [] } = fitTableDetails(entity, entity.columns);
  const columnUnique = new Set(entity.columns.filter(column => column.is_unique).map(column => column.name));
  const columnPrimary = new Set(entity.columns.filter(column => column.is_pk).map(column => column.name));
  const keyColumn = (name: string) => {
    const column = entity.columns.find(item => item.name === name);
    const prefix = dialect === 'mysql' && column ? mysqlKeyPrefix(column) : 0;
    return `${quoteIdentifier(name, dialect)}${prefix ? `(${prefix})` : ''}`;
  };
  const indexName = (name: string) => quoteIdentifier(dialect === 'postgresql' ? freeName(name, entity.name, taken) : name, dialect);
  const checkName = (name: string) => quoteIdentifier(dialect === 'mysql' ? freeName(name, entity.name, taken) : name, dialect);

  for (const constraint of constraints) {
    const columns = metadataColumns(entity, constraint.column_ids || []);
    if (constraint.kind === 'check') {
      if (!constraint.expression) continue;
      // The expression keeps the quotes of the SQL it came from: `name` in MySQL, "name" in PostgreSQL.
      const expression = replaceQuotedNames(constraint.expression, (columnName, quoted) => (
        entity.columns.some(column => column.name === columnName) ? quoteIdentifier(columnName, dialect) : quoted
      ));
      const name = constraint.name || (columns.length > 0 ? `${entity.name}_check_${columns.join('_')}` : '');
      statements.push(`ALTER TABLE ${table} ADD ${name ? `CONSTRAINT ${checkName(metadataName(name, ''))} ` : ''}CHECK (${expression});`);
      continue;
    }
    if (columns.length === 0) continue;
    const name = metadataName(constraint.name, `${entity.name}_${constraint.kind}_${columns.join('_')}`);
    if (constraint.kind === 'primary_key') {
      if (columns.length === 1 && columnPrimary.has(columns[0])) continue;
      statements.push(`ALTER TABLE ${table} ADD CONSTRAINT ${indexName(name)} PRIMARY KEY (${columns.map(keyColumn).join(', ')});`);
    } else if (constraint.kind === 'unique') {
      if (columns.length === 1 && columnUnique.has(columns[0])) continue;
      statements.push(`ALTER TABLE ${table} ADD CONSTRAINT ${indexName(name)} UNIQUE (${columns.map(keyColumn).join(', ')});`);
    }
  }

  // UNIQUE on a column takes no prefix, so MySQL gets an index for it.
  for (const column of entity.columns) {
    if (dialect !== 'mysql' || !column.is_unique || !mysqlKeyPrefix(column) || hasNamedUniqueIndex(entity, column)) continue;
    statements.push(`CREATE UNIQUE INDEX ${indexName(`${entity.name}_${column.name}_unique`)} ON ${table} (${keyColumn(column.name)});`);
  }

  for (const index of indexes) {
    const columns = metadataColumns(entity, index.column_ids || []);
    if (columns.length === 0) continue;
    if (columns.length === 1 && index.is_unique && columnUnique.has(columns[0]) && isAutomaticUniqueName(index.name, entity.name, columns[0])) continue;
    const name = indexName(metadataName(index.name, `${entity.name}_${index.is_unique ? 'unique' : 'idx'}_${columns.join('_')}`));
    const unique = index.is_unique ? 'UNIQUE ' : '';
    const algorithm = index.algorithm ? String(index.algorithm).toUpperCase() : '';
    const using = algorithm && dialect === 'mysql' ? ` USING ${algorithm}` : '';
    const postgresUsing = algorithm && dialect === 'postgresql' ? ` USING ${algorithm.toLowerCase()}` : '';
    statements.push(`CREATE ${unique}INDEX ${name}${using} ON ${table}${postgresUsing} (${columns.map(keyColumn).join(', ')});`);
  }

  return statements.join('\n');
}
