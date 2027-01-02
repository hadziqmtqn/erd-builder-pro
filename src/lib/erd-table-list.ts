import type { Node } from '@xyflow/react';
import type { Entity } from '@/types';

/** The tables whose own name, or the name of one of their columns, has the searched text, by name. */
export function filterERDTables(nodes: Node<Entity>[], search: string): Node<Entity>[] {
  const query = search.trim().toLowerCase();
  const has = (name: string) => name.toLowerCase().includes(query);
  return nodes
    .filter(({ data }) => !query || has(data.name) || data.columns.some(column => has(column.name)))
    .sort((a, b) => a.data.name.localeCompare(b.data.name));
}
