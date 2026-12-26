import type { Edge, Node } from '@xyflow/react';
import type { Column, Entity, Relationship, TableConstraint, TableIndex } from '@/types';
import { displayColumnDefault, formatColumnType } from './column-metadata';
import { getForeignKeyConstraintName } from './diagram-payload';
import { alignErdHandles, separateTables } from './erd-geometry';
import { buildERDRelationshipRows } from './erd-relationship-list';
import { isUniqueColumn, mergeTableDetails } from './sql-metadata';

export interface ErdCanvas {
  nodes: Node<Entity>[];
  edges: Edge[];
}

/** One line of the review: something the SQL adds to a table on the canvas, or changes in it. */
export interface SQLImportChange {
  name: string;
  /** What the canvas has now. Left out when the SQL adds it. */
  before?: string;
  after: string;
}

export interface SQLImportTable {
  name: string;
  changes: SQLImportChange[];
}

type RelationRules = Pick<Relationship, 'on_delete' | 'on_update' | 'constraint_name'>;

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// ─── REVIEW TEXT ──────────────────────────────────────────
// A difference is whatever makes these texts differ, so the review never applies something it does not show.

function describeColumn(column: Column, isUnique: boolean): string {
  const type = column.type.toUpperCase() === 'ENUM' && column.enum_values
    ? `ENUM(${column.enum_values.split(',').map(value => `'${value.trim()}'`).join(', ')})`
    : formatColumnType(column.type, column.max_length, column.numeric_precision, column.numeric_scale);
  const defaultValue = displayColumnDefault(column);
  return [
    type,
    column.is_nullable ? 'NULL' : 'NOT NULL',
    column.is_pk ? 'PK' : '',
    isUnique ? 'UNIQUE' : '',
    defaultValue ? `DEFAULT ${defaultValue}` : '',
    column.comment ? `COMMENT '${column.comment}'` : '',
  ].filter(Boolean).join(' ');
}

function describeDetail(item: TableConstraint | TableIndex, columns: Column[]): string {
  if ('kind' in item) return `CHECK (${item.expression})`;
  const names = item.column_ids.map(id => columns.find(column => column.id === id)?.name);
  return `${item.is_unique ? 'UNIQUE ' : ''}INDEX (${names.join(', ')})${item.algorithm === 'hash' ? ' USING HASH' : ''}`;
}

function describeRelation(rules: RelationRules, fromTable: string, fromColumn: string, toTable: string, toColumn: string): string {
  const rule = (event: string, action?: string | null) => (
    action && !sameName(action, 'no action') ? ` ON ${event} ${action.toUpperCase()}` : ''
  );
  const name = rules.constraint_name || getForeignKeyConstraintName(fromTable, fromColumn);
  return `FOREIGN KEY ${name} REFERENCES ${toTable} (${toColumn})${rule('DELETE', rules.on_delete)}${rule('UPDATE', rules.on_update)}`;
}

// ─── TABLES ───────────────────────────────────────────────

function freeTableName(name: string, nodes: Node<Entity>[]): string {
  let free = name;
  for (let count = 1; nodes.some(node => sameName(node.data.name, free)); count += 1) free = `${name}_imported_${count}`;
  return free;
}

function withFreeName(node: Node<Entity>, nodes: Node<Entity>[]): Node<Entity> {
  return { ...node, data: { ...node.data, name: freeTableName(node.data.name, nodes) } };
}

/** Updates the columns the SQL lists, adds the ones that are missing, and leaves every other column as it is. */
function mergeTable(current: Entity, imported: Entity): { entity: Entity; changes: SQLImportChange[] } {
  const changes: SQLImportChange[] = [];
  const columns = [...current.columns];

  for (const column of imported.columns) {
    const at = columns.findIndex(item => sameName(item.name, column.name));
    const after = describeColumn(column, isUniqueColumn(imported, column));
    if (at === -1) {
      changes.push({ name: column.name, after });
      columns.push({ ...column, sort_order: columns.length });
      continue;
    }
    const before = describeColumn(columns[at], isUniqueColumn(current, columns[at]));
    if (before === after) continue;
    changes.push({ name: columns[at].name, before, after });
    columns[at] = {
      ...columns[at],
      type: column.type,
      is_pk: column.is_pk,
      is_nullable: column.is_nullable,
      is_unique: column.is_unique,
      default_value: column.default_value,
      enum_values: column.enum_values || columns[at].enum_values,
      comment: column.comment,
      max_length: column.max_length,
      numeric_precision: column.numeric_precision,
      numeric_scale: column.numeric_scale,
    };
  }

  const details = mergeTableDetails(current, columns, imported);
  const known = [...(current.constraints ?? []), ...(current.indexes ?? [])];
  for (const item of [...(details.constraints ?? []), ...(details.indexes ?? [])]) {
    if (known.includes(item)) continue;
    const before = known.find(({ id }) => id === item.id);
    changes.push({
      name: item.name || 'Check',
      ...(before ? { before: describeDetail(before, columns) } : {}),
      after: describeDetail(item, columns),
    });
  }
  if (details.comment && details.comment !== current.comment) {
    changes.push({ name: 'Table comment', ...(current.comment ? { before: current.comment } : {}), after: details.comment });
  }
  return { entity: { ...current, ...details, columns }, changes };
}

// ─── RELATIONS ────────────────────────────────────────────

interface ImportedRelation {
  edge: Edge;
  from: RelationEnd;
  to: RelationEnd;
}

interface RelationEnd {
  node: Node<Entity>;
  column: Column;
  /** Compares with the ends of a relation on the canvas. */
  key: string;
}

/** The relations of the SQL with both ends on the merged tables. `tables` has the merged table for each imported node id. */
function placeRelations(imported: ErdCanvas, tables: Map<string, Node<Entity>>): ImportedRelation[] {
  const endOf = (nodeId: string, handle?: string | null): RelationEnd | null => {
    const source = imported.nodes.find(node => node.id === nodeId)?.data.columns.find(column => handle?.startsWith(`col-${column.id}-`));
    const node = tables.get(nodeId);
    const column = source && node?.data.columns.find(item => sameName(item.name, source.name));
    return node && column ? { node, column, key: `${node.id}.${column.name}` } : null;
  };
  return imported.edges.flatMap(edge => {
    const from = endOf(edge.source, edge.sourceHandle);
    const to = endOf(edge.target, edge.targetHandle);
    if (!from || !to) return [];
    const handles = { sourceHandle: `col-${from.column.id}-source`, targetHandle: `col-${to.column.id}-target` };
    return [{ edge: { ...edge, source: from.node.id, target: to.node.id, ...handles }, from, to }];
  });
}

/** Adds the relations the canvas lacks, and gives the others the rules and name of the SQL. */
function mergeRelations(
  canvas: ErdCanvas, relations: ImportedRelation[], onChange: (nodeId: string, change: SQLImportChange) => void,
): { edges: Edge[]; drawn: Set<string> } {
  const edges = [...canvas.edges];
  const drawn = new Set<string>();
  const rows = buildERDRelationshipRows(canvas.nodes, canvas.edges)
    .map(row => ({ ...row, from: `${row.fromNodeId}.${row.fromColumn}`, to: `${row.toNodeId}.${row.toColumn}` }));
  const isSame = (row: typeof rows[number], { from, to }: ImportedRelation) => (
    (row.from === from.key && row.to === to.key) || (row.from === to.key && row.to === from.key)
  );

  for (const relation of relations) {
    const { edge, from, to } = relation;
    const rules = (edge.data ?? {}) as RelationRules;
    const describe = (data: RelationRules, table = to.node.data.name, column = to.column.name) => (
      describeRelation(data, from.node.data.name, from.column.name, table, column)
    );
    const known = rows.find(row => isSame(row, relation));
    // A column refers to one table, so a relation the SQL no longer has is moved instead of a second one drawn.
    const row = known ?? rows.find(item => item.from === from.key && !drawn.has(item.id) && !relations.some(other => isSame(item, other)));
    if (!row) {
      edges.push(edge);
      drawn.add(edge.id);
      onChange(from.node.id, { name: from.column.name, after: describe(rules) });
      continue;
    }

    const at = edges.findIndex(item => item.id === row.id);
    const current = (edges[at].data ?? {}) as RelationRules;
    const data = { ...current, ...rules, constraint_name: rules.constraint_name ?? current.constraint_name };
    const before = known ? describe(current) : describe(current, row.toTable, row.toColumn);
    if (sameName(before, describe(data))) continue;
    onChange(from.node.id, { name: from.column.name, before, after: describe(data) });
    edges[at] = known ? { ...edges[at], data } : { ...edge, id: row.id, label: edges[at].label, data };
    if (!known) drawn.add(row.id);
  }
  return { edges, drawn };
}

// ─── IMPORT ───────────────────────────────────────────────

/** Adds every table of the SQL. A table whose name is taken gets a name of its own, so the canvas can hold copies. */
export function addSQLTables(canvas: ErdCanvas, imported: ErdCanvas): ErdCanvas {
  const nodes = separateTables(imported.nodes.reduce((placed, node) => [...placed, withFreeName(node, placed)], canvas.nodes));
  return { nodes, edges: [...canvas.edges, ...alignErdHandles(nodes, imported.edges)] };
}

interface SQLImport extends ErdCanvas {
  updated: SQLImportTable[];
  /** The names of the new tables. */
  added: string[];
}

/** Brings the tables of the SQL that are on the canvas up to date, and adds the others. */
export function mergeSQLTables(canvas: ErdCanvas, imported: ErdCanvas): SQLImport {
  const merged = [...canvas.nodes];
  const tables = new Map<string, Node<Entity>>();
  const changes = new Map(canvas.nodes.map(node => [node.id, [] as SQLImportChange[]]));

  for (const node of imported.nodes) {
    const at = canvas.nodes.findIndex(item => sameName(item.data.name, node.data.name));
    if (at === -1) {
      const added = withFreeName(node, merged);
      merged.push(added);
      tables.set(node.id, added);
      continue;
    }
    const table = mergeTable(merged[at].data, node.data);
    if (table.changes.length > 0) merged[at] = { ...merged[at], data: table.entity };
    changes.get(merged[at].id)!.push(...table.changes);
    tables.set(node.id, merged[at]);
  }

  // The foreign keys of a new table come with it, so they have no line of their own.
  const { edges, drawn } = mergeRelations(canvas, placeRelations(imported, tables), (nodeId, change) => changes.get(nodeId)?.push(change));
  const nodes = separateTables(merged);
  return {
    nodes,
    edges: edges.map(edge => (drawn.has(edge.id) ? alignErdHandles(nodes, [edge])[0] : edge)),
    updated: canvas.nodes.map(node => ({ name: node.data.name, changes: changes.get(node.id)! })).filter(table => table.changes.length > 0),
    added: merged.slice(canvas.nodes.length).map(node => node.data.name),
  };
}

/** Merges the SQL. When the canvas has every table as it is, there is nothing to merge, and each table comes as a copy. */
export function importSQLTables(canvas: ErdCanvas, imported: ErdCanvas): SQLImport {
  const merged = mergeSQLTables(canvas, imported);
  if (merged.updated.length > 0 || merged.added.length > 0) return merged;
  const copies = addSQLTables(canvas, imported);
  return { ...copies, updated: [], added: copies.nodes.slice(canvas.nodes.length).map(node => node.data.name) };
}
