import type { Edge, Node } from '@xyflow/react';
import type { Column, Entity } from '@/types';
import type { FkAction, FkEvent } from './erd-plain-labels';
import { RELATIONSHIP_TYPES } from './utils';

export interface ERDRelationshipRow {
  id: string;
  fromNodeId: string;
  fromTable: string;
  fromColumn: string;
  toNodeId: string;
  toTable: string;
  toColumn: string;
  type: string;
  constraintName?: string;
}

/** The column of a connection point: `col-<id>-source-l` and so on. */
export const columnIdFromHandle = (handle?: string | null) =>
  handle ? handle.replace(/^col-/, '').replace(/-(source|target)(-(l|r))?$/, '') : null;

interface RelationshipEnd { table: Entity; columnId: string | null; column?: Column }

/**
 * The two ends of a relationship: the child holds the foreign key, and the parent is the table it points to. `null` when
 * one of the tables is not on the canvas.
 */
export function relationshipEnds(nodes: Node<Entity>[] | Map<string, Node<Entity>>, edge: Edge): { child: RelationshipEnd; parent: RelationshipEnd } | null {
  const find = (id: string) => Array.isArray(nodes) ? nodes.find(node => node.id === id) : nodes.get(id);
  const endAt = (node: Node<Entity>, handle?: string | null): RelationshipEnd => {
    const columnId = columnIdFromHandle(handle);
    return { table: node.data.id === node.id ? node.data : { ...node.data, id: node.id }, columnId, column: node.data.columns.find(({ id }) => id === columnId) };
  };
  const sourceNode = find(edge.source), targetNode = find(edge.target);
  if (!sourceNode || !targetNode) return null;
  const source = endAt(sourceNode, edge.sourceHandle), target = endAt(targetNode, edge.targetHandle);
  // Edges drawn from a PK column keep the PK as source; onConnect uses the same rule to find the FK side.
  return source.column?.is_pk && !target.column?.is_pk ? { child: target, parent: source } : { child: source, parent: target };
}

/** What has to change when the column of a relationship becomes required: no database accepts SET NULL there. */
export const actionsForRequired = (actions: Record<FkEvent, FkAction>): Partial<Record<FkEvent, FkAction>> => ({
  ...(actions.on_delete === 'SET NULL' && { on_delete: 'NO ACTION' }),
  ...(actions.on_update === 'SET NULL' && { on_update: 'NO ACTION' }),
});

export function buildERDRelationshipRows(nodes: Node<Entity>[], edges: Edge[]): ERDRelationshipRow[] {
  const nodesById = new Map(nodes.map(node => [node.id, node]));
  const defaultType = RELATIONSHIP_TYPES[1].shortLabel;

  return edges.flatMap(edge => {
    const ends = relationshipEnds(nodesById, edge);
    if (!ends) return [];
    const { child, parent } = ends;
    const type = RELATIONSHIP_TYPES.find(item => item.shortLabel === edge.label)?.shortLabel ?? defaultType;
    const constraintName = String((edge.data as Record<string, unknown> | undefined)?.constraint_name ?? '').trim();

    return [{
      id: edge.id,
      fromNodeId: child.table.id,
      fromTable: child.table.name,
      fromColumn: child.column?.name ?? child.columnId ?? '',
      toNodeId: parent.table.id,
      toTable: parent.table.name,
      toColumn: parent.column?.name ?? parent.columnId ?? '',
      type,
      ...(constraintName ? { constraintName } : {}),
    }];
  });
}
