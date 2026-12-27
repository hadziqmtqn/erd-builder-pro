import type { Node } from '@xyflow/react';
import type { Column, Entity } from '@/types';
import { COLUMN_TYPES } from '../../../lib/utils.js';
import { parseTypeModifiers, supportsColumnLength, supportsNumericPrecision } from '../../../lib/column-metadata.js';
import { fitTableDetails } from '../../../lib/table-details.js';
import { extractColumnMutations, type ColumnMutation } from '../chatUtils.js';

const key = (value: string) => value.trim().toLowerCase();

/** AI is told to use plain type names, but VARCHAR(500) also occurs. */
function plainType(type: unknown): string {
  const name = String(type).replace(/\(.*\)/, '').trim().toUpperCase();
  return COLUMN_TYPES.includes(name) ? name : 'VARCHAR';
}

/** The length and precision of a column: given on their own, then inside the type, then what the column had. */
function columnSizes(type: string, values: Record<string, any>, current?: Column) {
  const inType = parseTypeModifiers(values.type);
  const number = (...candidates: unknown[]) => {
    const found = candidates.find(candidate => candidate != null);
    return found == null ? null : Number(found);
  };
  // TEXT does not take over the length of the type it replaces.
  const oldLength = type !== current?.type && type.endsWith('TEXT') ? null : current?.max_length;
  const hasLength = supportsColumnLength(type);
  const hasPrecision = supportsNumericPrecision(type);

  return {
    max_length: (hasLength && number(values.max_length, values.maxLength, inType.max_length, oldLength)) || null,
    numeric_precision: (hasPrecision && number(values.numeric_precision, values.numericPrecision, inType.numeric_precision, current?.numeric_precision)) || null,
    numeric_scale: hasPrecision ? number(values.numeric_scale, values.numericScale, inType.numeric_scale, current?.numeric_scale) : null,
  };
}

function newColumn(name: string, values: Record<string, any>, sortOrder: number): Column {
  const type = plainType(values.type);
  return {
    id: crypto.randomUUID(),
    name,
    type,
    is_pk: values.is_pk || false,
    is_nullable: values.is_nullable || false,
    comment: values.comment || '',
    ...columnSizes(type, values),
    sort_order: sortOrder,
  };
}

function changedColumn(column: Column, values: Record<string, any>): Column {
  const type = values.type ? plainType(values.type) : column.type;
  return {
    ...column,
    name: values.name || column.name,
    type,
    is_pk: values.is_pk ?? column.is_pk,
    is_nullable: values.is_nullable ?? column.is_nullable,
    comment: values.comment === undefined ? column.comment : values.comment || '',
    ...columnSizes(type, values, column),
  };
}

/** The table with these changes, or the same table when none of them fits its columns. */
function changeTable(node: Node<Entity>, mutations: ColumnMutation[]): Node<Entity> {
  const before = node.data.columns || [];
  let columns = before;
  let sortOrder = before.reduce((max, column) => Math.max(max, column.sort_order || 0), -1);

  for (const { type, name, values } of mutations) {
    const isNamed = (column: Column) => key(column.name) === key(name);
    if (!columns.some(isNamed)) {
      if (type === 'add_column') columns = [...columns, newColumn(name, values, ++sortOrder)];
    } else if (type === 'drop_column') {
      columns = columns.filter(column => !isNamed(column));
    } else {
      // Also a column to add that the table already has, so a second Append never makes a twin.
      columns = columns.map(column => (isNamed(column) ? changedColumn(column, values) : column));
    }
  }
  if (columns === before) return node;
  return { ...node, selected: undefined, data: { ...node.data, ...fitTableDetails(node.data, columns), columns } };
}

/** The selected table that an answer without a table name is about: the one that has most of the columns it mentions. */
function selectedTable(selected: Node<Entity>[], mutations: ColumnMutation[]): Node<Entity> | undefined {
  const mentioned = new Set(mutations.filter(mutation => mutation.type !== 'add_column').map(mutation => key(mutation.name)));
  const matches = (node: Node<Entity>) => (node.data.columns || []).filter(column => mentioned.has(key(column.name))).length;
  return [...selected].sort((a, b) => matches(b) - matches(a))[0];
}

/**
 * Applies the column changes of an "Edit Columns" answer. Each one goes to the table that the answer names, whatever is
 * selected now; only an answer without a table name needs a selected table. Null when there is nothing to apply.
 */
export function applyColumnMutations(nodes: Node<Entity>[], answer: string, selectedIds: string[]): Node<Entity>[] | null {
  const selected = selectedIds.flatMap(id => nodes.find(node => node.id === id) ?? []);
  const changes = new Map<Node<Entity>, ColumnMutation[]>();
  for (const { table, mutations } of extractColumnMutations(answer)) {
    const node = table === null ? selectedTable(selected, mutations) : nodes.find(item => key(item.data.name) === key(table));
    if (node) changes.set(node, [...(changes.get(node) ?? []), ...mutations]);
  }

  const updated = nodes.map(node => changeTable(node, changes.get(node) ?? []));
  return updated.some((node, index) => node !== nodes[index]) ? updated : null;
}
