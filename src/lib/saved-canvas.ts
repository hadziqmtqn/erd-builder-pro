import type { Edge, Node } from '@xyflow/react';
import type { Entity } from '@/types';

export interface SavedCanvas { nodes: Node<Entity>[]; edges: Edge[] }

/**
 * Whether the canvas is still the one the last save wrote. The contents of tables and the relationships are compared by
 * reference: an edit, an undo and a reload make new objects. Selecting or measuring a table does not count as an edit.
 */
export function isSameCanvas(saved: SavedCanvas | null, nodes: Node<Entity>[], edges: Edge[]): boolean {
  return !!saved && saved.nodes.length === nodes.length && saved.edges.length === edges.length
    && saved.nodes.every((node, i) => node.id === nodes[i].id && node.data === nodes[i].data
      && node.position.x === nodes[i].position.x && node.position.y === nodes[i].position.y)
    && saved.edges.every((edge, i) => edge === edges[i]);
}
