import { addEdge, type Edge, type Node } from '@xyflow/react';
import type { Column, Entity } from '@/types';
import { nameKey } from './column-names';
import { getForeignKeyConstraintName } from './diagram-payload';
import { alignErdHandles } from './erd-geometry';
import { columnIdFromHandle, relationshipEnds } from './erd-relationship-list';
import { canRelateTypes } from './relation-types';
import { singularTableName } from './table-names-singular';

type Canvas = { nodes: Node<Entity>[]; edges: Edge[] };

interface Pair { parent: Entity; child: Entity; key: Column; isSelf: boolean; name: string }
/**
 * What the second click of Link tables does (ERD-014.18): `new` adds a column, `use` links a column that is there, and
 * `ask` needs a name first, because the column that would get the link is taken.
 */
export type LinkPlan = Pair & (
  | { kind: 'new' }
  | { kind: 'use'; column: Column }
  | { kind: 'ask'; column: Column; why: 'linked' | 'other' | 'type'; /** The table that `column` already points to. */ linkedTo: string }
);

export const primaryKeys = (table: Entity): Column[] => table.columns.filter(column => column.is_pk);
/** A typed name as it is stored. */
export const tidyColumnName = (text: string): string => text.trim().replace(/\s+/g, '_');
export const hasColumn = (table: Entity, name: string): boolean => table.columns.some(column => nameKey(column.name) === nameKey(name));

const tableOf = (nodes: Node<Entity>[], id: string) => {
  const node = nodes.find(item => item.id === id);
  return node && (node.data.id === id ? node.data : { ...node.data, id });
};
const sortColumns = (columns: Column[]) => [...columns].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
const numbered = (columns: Column[]) => columns.map((column, index) => column.sort_order === index ? column : { ...column, sort_order: index });

function columnName(parent: Entity, key: Column, isSelf: boolean) {
  if (isSelf) return { name: `parent_${key.name}`, others: [] };
  // A key that already has the name of its table, such as `customer_id`, keeps it.
  const withTable = (word: string) => nameKey(key.name).startsWith(`${nameKey(word)}_`) ? key.name : `${tidyColumnName(word)}_${key.name}`;
  return { name: withTable(singularTableName(parent.name)), others: [withTable(parent.name)] };
}

/** What a link from `parentId` to `childId` would do. `null` when the parent does not have exactly one primary key column. */
export function planLink({ nodes, edges }: Canvas, parentId: string, childId: string): LinkPlan | null {
  const parent = tableOf(nodes, parentId), child = tableOf(nodes, childId);
  if (!parent || !child) return null;
  const keys = primaryKeys(parent);
  if (keys.length !== 1) return null;
  const [key] = keys;
  const isSelf = parentId === childId;
  const { name, others } = columnName(parent, key, isSelf);
  const pair: Pair = { parent, child, key, isSelf, name };
  const column = [name, ...others].map(nameKey)
    .map(wanted => child.columns.find(item => nameKey(item.name) === wanted && !(isSelf && item.id === key.id))).find(Boolean);
  if (!column) return { ...pair, kind: 'new' };

  // One column points to one key (the rule of `onConnect`), and two columns have one relationship, whichever side it starts from.
  for (const edge of edges) {
    const ends = relationshipEnds(nodes, edge);
    if (!ends) continue;
    const isChild = ends.child.table.id === childId && ends.child.columnId === column.id;
    const isReversed = ends.parent.table.id === childId && ends.parent.columnId === column.id
      && ends.child.table.id === parentId && ends.child.columnId === key.id;
    if (!isChild && !isReversed) continue;
    const isSame = isReversed || ends.parent.table.id === parentId;
    return { ...pair, kind: 'ask', column, why: isSame ? 'linked' : 'other', linkedTo: isSame ? parent.name : ends.parent.table.name };
  }
  return canRelateTypes(column.type, key.type) ? { ...pair, kind: 'use', column } : { ...pair, kind: 'ask', column, why: 'type', linkedTo: '' };
}

/** A key that counts by itself is stored in another table as a plain number. */
const PLAIN_TYPES: Record<string, string> = { SERIAL: 'INT', BIGSERIAL: 'BIGINT', SMALLSERIAL: 'SMALLINT' };

/** The optional column that holds the link: it has the type of the key, with its length. */
export function linkColumn(key: Column, id: string, name: string): Column {
  const { type, max_length, numeric_precision, numeric_scale, enum_values, enum_name } = key;
  return {
    id, name, type: PLAIN_TYPES[type.toUpperCase()] ?? type, is_pk: false, is_nullable: true, is_unique: false, default_value: null, _is_fk: true,
    max_length, numeric_precision, numeric_scale, ...(enum_values && { enum_values }), ...(enum_name && { enum_name }),
  };
}

/** Adds the column after the primary key and the other columns that hold a link. */
function withLinkColumn(columns: Column[], column: Column): Column[] {
  const sorted = sortColumns(columns);
  const last = sorted.map(item => Boolean(item.is_pk || item._is_fk)).lastIndexOf(true);
  return numbered([...sorted.slice(0, last + 1), column, ...sorted.slice(last + 1)]);
}

const replaceTable = (nodes: Node<Entity>[], id: string, columns: Column[]) =>
  nodes.map(node => node.id === id ? { ...node, data: { ...node.data, columns } } : node);

/** The relationship that dragging from the column to the key makes too (`onConnect`), on the sides that face each other. */
function linkEdge({ nodes, edges }: Canvas, { parent, child, key }: Pair, column: Column): { edges: Edge[]; edge: Edge } {
  const isOneToOne = column.is_unique || (column.is_pk && primaryKeys(child).length === 1);
  const [candidate] = alignErdHandles(nodes, [{
    source: child.id, target: parent.id, sourceHandle: `col-${column.id}-source`, targetHandle: `col-${key.id}-target`,
    animated: false, type: 'smoothstep', label: isOneToOne ? '1:1' : '1:N',
    data: { constraint_name: getForeignKeyConstraintName(child.name, column.name) },
  } as unknown as Edge]);
  const next = addEdge(candidate, edges);
  return { edges: next, edge: next[next.length - 1] };
}

/** The canvas with the link of `plan` in it, and the id of the new relationship. `name` is the answer to an `ask`. */
export function applyLink(canvas: Canvas, plan: LinkPlan, columnId: string, name = plan.name): Canvas & { edgeId: string } {
  const column = plan.kind === 'use' ? plan.column : linkColumn(plan.key, columnId, name);
  const columns = plan.kind === 'use'
    ? plan.child.columns.map(item => item.id === column.id ? { ...item, _is_fk: !item.is_pk } : item)
    : withLinkColumn(plan.child.columns, column);
  const { edges, edge } = linkEdge(canvas, plan, column);
  return { nodes: replaceTable(canvas.nodes, plan.child.id, columns), edges, edgeId: edge.id };
}

export const LINK_PREVIEW_ID = 'link-preview';
/** What is drawn while the second table is chosen. It never goes into the file. */
export function previewLink(canvas: Canvas, plan: LinkPlan, typedName: string): Canvas {
  const { nodes, edges, edgeId } = applyLink(canvas, plan, LINK_PREVIEW_ID, plan.kind === 'ask' ? tidyColumnName(typedName) || '…' : plan.name);
  const edge = edges.find(({ id }) => id === edgeId)!;
  const columnId = columnIdFromHandle(edge.sourceHandle);
  return {
    nodes: nodes.map(node => node.id === plan.child.id
      ? { ...node, data: { ...node.data, columns: node.data.columns.map(column => column.id === columnId ? { ...column, _isPreview: true } : column) } }
      : node),
    edges: [...canvas.edges, { ...edge, id: LINK_PREVIEW_ID, className: 'erd-link-preview', selectable: false, reconnectable: false }],
  };
}

/** Gives a table without a primary key one, as its first column. */
export function addIdColumn(nodes: Node<Entity>[], tableId: string, columnId: string): Node<Entity>[] {
  const table = tableOf(nodes, tableId);
  if (!table || primaryKeys(table).length > 0) return nodes;
  const base = `${tidyColumnName(singularTableName(table.name))}_id`;
  const names = ['id', base, ...table.columns.map((_, index) => `${base}_${index + 1}`)];
  const name = names.find(item => !hasColumn(table, item)) ?? base;
  const key: Column = { id: columnId, name, type: 'INT', is_pk: true, is_nullable: false };
  return replaceTable(nodes, tableId, numbered([key, ...sortColumns(table.columns)]));
}
