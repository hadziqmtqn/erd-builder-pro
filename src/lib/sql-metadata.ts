import type { Column, Entity, TableConstraint, TableIndex } from '../types';
import type { ParsedSchema, ParsedTable } from './sql-clauses.js';
import { replaceQuotedNames } from './sql-lexer.js';

export interface ParsedRelation {
  sourceTable: string;
  sourceColumn: string;
  targetTable: string;
  targetColumn: string;
  data: { on_delete: string | null; on_update: string | null; constraint_name: string | null };
}

const sameName = (a?: string | null, b?: string | null) => Boolean(a && b && a.toLowerCase() === b.toLowerCase());

function metadataId(kind: string, table: string, key: string, taken: { id: string }[]): string {
  const base = `${kind}:${table}:${key}`.replace(/[^A-Za-z0-9:_-]/g, '_');
  let id = base;
  // Checks such as `a > 0` and `a < 0` are the same text once their symbols are replaced.
  for (let count = 2; taken.some(item => item.id === id); count += 1) id = `${base}_${count}`;
  return id;
}

/** MySQL, PostgreSQL, Prisma, Laravel and the DBML editor make up these names, so the Unique mark on the column says it all. */
export function isAutomaticUniqueName(name: string | null, table: string, column: string): boolean {
  return !name || [column, `${table}_${column}_key`, `${table}_${column}_unique`, `unique:${column}`]
    .some(automatic => automatic.toLowerCase() === name.toLowerCase());
}

/** Puts the comment, checks and indexes of a parsed table on its entity, in the shapes dbmlToERD produces. */
export function applyTableDetails(entity: Entity, table: ParsedTable): void {
  const constraints: TableConstraint[] = [];
  const indexes: TableIndex[] = [];

  for (const { type, name, expression: source } of table.constraints) {
    if (type !== 'CHECK' || !source) continue;
    // Columns are imported in lower case, and a quoted name in the check has to match them.
    const expression = replaceQuotedNames(source, (columnName, quoted) => (
      entity.columns.some(column => column.name === columnName.toLowerCase()) ? quoted.toLowerCase() : quoted
    ));
    if (constraints.some(item => (name ? item.name === name : item.expression === expression))) continue;
    constraints.push({ id: metadataId('constraint', table.name, name || expression, constraints), entity_id: entity.id, kind: 'check', name, column_ids: [], expression });
  }

  for (const index of table.indexes) {
    const columns = index.columns.flatMap(name => entity.columns.find(column => column.name === name) ?? []);
    if (columns.length !== index.columns.length) continue;
    if (index.is_unique && columns.length === 1) {
      columns[0].is_unique = true;
      if (isAutomaticUniqueName(index.name, table.name, columns[0].name)) continue;
    }
    const name = index.name || `${index.is_unique ? 'unique' : 'index'}:${index.columns.join(',')}`;
    if (indexes.some(item => item.name === name)) continue;
    indexes.push({
      id: metadataId('index', table.name, name, indexes),
      entity_id: entity.id,
      name,
      column_ids: columns.map(column => column.id),
      is_unique: index.is_unique,
      algorithm: index.algorithm,
    });
  }

  entity.comment = table.comment;
  entity.constraints = constraints;
  entity.indexes = indexes;
}

/** Lists the foreign keys of CREATE TABLE and ALTER TABLE as one relation per column, which is how the ERD draws them. */
export function listRelations(schema: ParsedSchema): ParsedRelation[] {
  const tableFks = schema.tables.flatMap(table => table.constraints
    .filter(constraint => constraint.type === 'FOREIGN_KEY')
    .map(({ columns, refTable, refColumns, name, onDelete, onUpdate }) => ({
      sourceTable: table.name, sourceCols: columns, targetTable: refTable ?? '', targetCols: refColumns ?? [], name, onDelete, onUpdate,
    })));

  return [...tableFks, ...schema.alterFks].flatMap(fk => fk.sourceCols.map((column, position) => ({
    sourceTable: fk.sourceTable,
    sourceColumn: column,
    targetTable: fk.targetTable,
    targetColumn: fk.targetCols[position] || column,
    data: {
      on_delete: fk.onDelete ?? null,
      on_update: fk.onUpdate ?? null,
      // The export writes one constraint per relation, so a composite key would repeat its name.
      constraint_name: fk.sourceCols.length === 1 ? fk.name : null,
    },
  })));
}

/** A column is unique by its own mark, or by a unique index or constraint on nothing else. */
export function isUniqueColumn(entity: Entity, column: Column): boolean {
  const isAlone = (ids?: string[]) => ids?.length === 1 && ids[0] === column.id;
  return Boolean(column.is_unique)
    || (entity.indexes ?? []).some(index => index.is_unique && isAlone(index.column_ids))
    || (entity.constraints ?? []).some(constraint => constraint.kind === 'unique' && isAlone(constraint.column_ids));
}

/**
 * Adds the comment, checks and indexes of an imported table to the ones a table on the canvas has. One with the same
 * name is replaced and the rest stays, because an import never deletes. Only a key or unique entry goes when the
 * imported column is no longer a key or unique: it would bring the old mark back.
 * `columns` are the columns the table has after the import.
 */
export function mergeTableDetails(current: Entity, columns: Column[], imported: Entity): Pick<Entity, 'comment' | 'constraints' | 'indexes'> {
  const importedColumn = (id: string) => {
    const name = current.columns.find(column => column.id === id)?.name;
    return imported.columns.find(column => sameName(column.name, name));
  };
  const losesKey = (id: string) => importedColumn(id)?.is_pk === false;
  const losesUnique = (ids?: string[]) => {
    const column = ids?.length === 1 ? importedColumn(ids[0]) : undefined;
    return column !== undefined && !isUniqueColumn(imported, column);
  };
  const columnIds = (ids: string[] = []) => ids.flatMap(id => {
    const name = imported.columns.find(column => column.id === id)?.name;
    return columns.find(column => sameName(column.name, name))?.id ?? [];
  });

  const constraints = (current.constraints ?? []).filter(({ kind, column_ids }) => (
    kind === 'primary_key' ? !column_ids?.some(losesKey) : kind !== 'unique' || !losesUnique(column_ids)
  ));
  for (const check of imported.constraints ?? []) {
    if (check.kind !== 'check') continue;
    const at = constraints.findIndex(item => item.kind === 'check'
      && (item.name && check.name ? sameName(item.name, check.name) : item.expression === check.expression));
    if (at === -1) constraints.push({ ...check, id: metadataId('constraint', current.name, check.name || check.expression || '', constraints), entity_id: current.id, column_ids: columnIds(check.column_ids) });
    else if (constraints[at].expression !== check.expression) constraints[at] = { ...constraints[at], expression: check.expression };
  }

  const indexes = (current.indexes ?? []).filter(index => !index.is_unique || !losesUnique(index.column_ids));
  for (const index of imported.indexes ?? []) {
    const next = { ...index, entity_id: current.id, column_ids: columnIds(index.column_ids) };
    const at = indexes.findIndex(item => sameName(item.name, index.name));
    const known = indexes[at];
    if (!known) indexes.push({ ...next, id: metadataId('index', current.name, index.name, indexes) });
    // Both databases use btree when the SQL names no type.
    else if (known.column_ids.join() !== next.column_ids.join() || Boolean(known.is_unique) !== Boolean(next.is_unique)
      || (known.algorithm ?? 'btree') !== (next.algorithm ?? 'btree')) indexes[at] = { ...next, id: known.id, name: known.name };
  }

  return { comment: imported.comment || current.comment, constraints, indexes };
}
