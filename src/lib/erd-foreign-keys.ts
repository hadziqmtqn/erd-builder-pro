import type { Edge, Node } from '@xyflow/react';
import type { Entity } from '../types';

/** Sets `_is_fk` (the FK badge, also read by exports) on the columns the relationships start from. The API does not
 *  send it, so columns that come from the server need it again. Tables whose marks are already right keep
 *  their reference, and `nodes` itself is returned when no table changes. */
export function markForeignKeyColumns(nodes: Node<Entity>[], edges: Edge[]): Node<Entity>[] {
  const foreignKeys = new Map<string, Set<string>>();
  for (const edge of edges) {
    const columnId = edge.sourceHandle?.replace(/^col-/, '').replace(/-(source|target)(-(l|r))?$/, '');
    if (!columnId) continue;
    const columnIds = foreignKeys.get(edge.source);
    if (columnIds) columnIds.add(columnId);
    else foreignKeys.set(edge.source, new Set([columnId]));
  }

  let changed = false;
  const marked = nodes.map(node => {
    const columnIds = foreignKeys.get(node.id);
    // A column cannot be both PK and FK, so a primary key never gets the mark.
    const isForeignKey = (column: Entity['columns'][number]) => !column.is_pk && !!columnIds?.has(column.id);
    if (node.data.columns.every(column => !!column._is_fk === isForeignKey(column))) return node;
    changed = true;
    return {
      ...node,
      data: { ...node.data, columns: node.data.columns.map(column => ({ ...column, _is_fk: isForeignKey(column) })) },
    };
  });
  return changed ? marked : nodes;
}
