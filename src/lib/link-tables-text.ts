import type { Edge, Node } from '@xyflow/react';
import type { Column, Entity } from '@/types';
import { typeLabel } from './column-type-names';
import { relationshipEnds } from './erd-relationship-list';
import { hasColumn, linkColumn, LINK_PREVIEW_ID, planLink, primaryKeys, tidyColumnName, type LinkPlan } from './link-tables';

/** A piece of a sentence: plain words, the name of a table, or the name of a column. */
export type TextPart = string | { table: string } | { column: string };
export interface LinkText { title: string; /** The table that the title ends with. */ table?: string; parts: TextPart[] }

const newColumn = (key: Column) => ` (${typeLabel(linkColumn(key, '', ''))}, optional).`;

/** The table that most relationships point to, as the example of a main table. */
function mostUsedTable(nodes: Node<Entity>[], edges: Edge[]): string | null {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const counts = new Map<string, number>();
  for (const edge of edges) {
    const parent = relationshipEnds(byId, edge)?.parent.table;
    if (parent) counts.set(parent.id, (counts.get(parent.id) ?? 0) + 1);
  }
  let best: string | null = null, most = 0;
  for (const { id, data } of nodes) if ((counts.get(id) ?? 0) > most) { most = counts.get(id)!; best = data.name; }
  return best;
}

/** The first step: the main table. `table` is the one that is pointed at. */
export function firstStepText(nodes: Node<Entity>[], edges: Edge[], table?: Entity): LinkText {
  const title = 'Click the main table first';
  const keys = table ? primaryKeys(table).length : 1;
  if (table && keys === 0) return { title, parts: [{ table: table.name }, ' has no primary key yet.'] };
  if (table && keys > 1) return { title, parts: [{ table: table.name }, ` has ${keys} primary key columns, so it cannot be the main table.`] };
  const example = mostUsedTable(nodes, edges);
  return { title, parts: example ? ['The one other tables belong to, such as ', { table: example }, '.'] : ['The one other tables belong to.'] };
}

/** A table that was clicked first and cannot be the main table as it is. */
export function refusedTableText(table: Entity): LinkText {
  const keys = primaryKeys(table).length;
  return keys === 0
    ? { title: 'No primary key yet in', table: table.name, parts: ['Other tables need one to point to.'] }
    : { title: 'This cannot be the main table:', table: table.name, parts: [`It has ${keys} primary key columns, and Link tables needs one. Click another table.`] };
}

const whyAsked = (plan: Extract<LinkPlan, { kind: 'ask' }>): TextPart[] => {
  const column = { column: plan.column.name };
  if (plan.why === 'linked') return [' already links to ', { table: plan.parent.name }, ' with ', column, '. '];
  if (plan.why === 'other') return [' already uses ', column, ' for ', { table: plan.linkedTo }, '. '];
  return [' has ', column, ` of type ${typeLabel(plan.column)}, but ${plan.parent.name}.${plan.key.name} is ${typeLabel(plan.key)}. `];
};

/** The second step: the table that gets the link. `plan` is missing until a table is pointed at. */
export function secondStepText(parent: Entity, plan: LinkPlan | null): LinkText {
  const result = (...parts: TextPart[]): LinkText => ({ title: 'Now click the table that belongs to', table: parent.name, parts });
  if (!plan) {
    const empty = { id: LINK_PREVIEW_ID, position: { x: 0, y: 0 }, data: { id: LINK_PREVIEW_ID, name: '', x: 0, y: 0, color: '', columns: [] } };
    const other = planLink({ nodes: [{ id: parent.id, position: { x: 0, y: 0 }, data: parent }, empty], edges: [] }, parent.id, LINK_PREVIEW_ID);
    return other ? result('It gets a new column, ', { column: other.name }, newColumn(other.key)) : result();
  }
  const child = { table: plan.child.name };
  if (plan.kind === 'use') return result(child, ' already has ', { column: plan.column.name }, '. It will be linked, no column is added.');
  if (plan.kind === 'ask') return result(child, ...whyAsked(plan), 'You name the new column next.');
  return plan.isSelf
    ? result('Click ', child, ' again to link it to itself with ', { column: plan.name }, newColumn(plan.key))
    : result(child, ' gets ', { column: plan.name }, newColumn(plan.key));
}

const PEOPLE = /user|person|people|member|employee|staff|customer|pelanggan|siswa|guru|karyawan|anggota/i;
/** The name field: why it is asked, an example, and what is wrong with the typed name. */
export function nameStepText(plan: Extract<LinkPlan, { kind: 'ask' }>, text: string): LinkText & { example: string; error: string; canLink: boolean } {
  const name = tidyColumnName(text);
  const isTaken = name !== '' && hasColumn(plan.child, name);
  return {
    title: 'Name the new column in', table: plan.child.name,
    parts: ['It', ...whyAsked(plan), ...(plan.why === 'linked' ? ['Say what this one is for.'] : [])],
    example: plan.isSelf ? `main_${plan.name}` : PEOPLE.test(plan.parent.name) ? 'approved_by' : `previous_${plan.name}`,
    error: isTaken ? `${plan.child.name} already has ${name}.` : '',
    canLink: name !== '' && !isTaken,
  };
}
