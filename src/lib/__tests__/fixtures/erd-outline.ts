import type { Edge, Node } from '@xyflow/react';
import type { Entity, Relationship } from '../../../types';

type RelationRules = Pick<Relationship, 'on_delete' | 'on_update' | 'constraint_name'>;

/** The schema on a canvas without its ids: constraints, indexes and relations name the columns they point to. */
export function outlineErd({ nodes, edges }: { nodes: Node<Entity>[]; edges: Edge[] }) {
  const columnName = (nodeId: string, columnId = '') => {
    const table = nodes.find(node => node.id === nodeId)?.data;
    return `${table?.name}.${table?.columns.find(column => column.id === columnId)?.name}`;
  };
  const tables = Object.fromEntries(nodes.map(({ data }) => {
    const names = (ids: string[] = []) => ids.map(id => data.columns.find(column => column.id === id)?.name);
    return [data.name, {
      comment: data.comment,
      columns: Object.fromEntries(data.columns.map(column => [column.name, column])),
      constraints: data.constraints?.map(({ kind, name, column_ids, expression }) => ({ kind, name, columns: names(column_ids), expression })),
      indexes: data.indexes?.map(({ name, column_ids, is_unique, algorithm }) => ({ name, columns: names(column_ids), is_unique, algorithm })),
    }];
  }));
  const relations = edges.map(edge => ({
    from: columnName(edge.source, edge.sourceHandle?.replace(/^col-|-source(-l)?$/g, '')),
    to: columnName(edge.target, edge.targetHandle?.replace(/^col-|-target(-r)?$/g, '')),
    ...edge.data as RelationRules | undefined,
  }));
  return { tables, relations };
}
