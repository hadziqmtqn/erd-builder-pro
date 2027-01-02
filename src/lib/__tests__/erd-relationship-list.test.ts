import { describe, expect, it } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import type { Entity } from '@/types';
import { actionsForRequired, buildERDRelationshipRows, relationshipEnds } from '../erd-relationship-list';

const node = (id: string, name: string, columns: string[]): Node<Entity> => ({
  id,
  type: 'entity',
  position: { x: 0, y: 0 },
  data: { id, name, x: 0, y: 0, color: '#000', columns: columns.map(column => ({ id: `${id}-${column}`, name: column, type: 'int', is_pk: column === 'id', is_nullable: false })) },
});

const edge = (id: string, source: string, sourceColumn: string, target: string, targetColumn: string, extra: Partial<Edge> = {}): Edge => ({
  id,
  source,
  target,
  sourceHandle: `col-${source}-${sourceColumn}-source`,
  targetHandle: `col-${target}-${targetColumn}-target-r`,
  ...extra,
});

const nodes = [
  node('u', 'users', ['id']),
  node('c', 'customers', ['id']),
  node('o', 'orders', ['id', 'customer_id', 'approved_by']),
];

describe('buildERDRelationshipRows', () => {
  it('lists the foreign key side first with its type and constraint name', () => {
    const rows = buildERDRelationshipRows(nodes, [
      edge('e1', 'o', 'customer_id', 'c', 'id', { label: '1:1', data: { constraint_name: ' fk_orders_customer ' } }),
    ]);

    expect(rows).toEqual([{
      id: 'e1', fromNodeId: 'o', fromTable: 'orders', fromColumn: 'customer_id',
      toNodeId: 'c', toTable: 'customers', toColumn: 'id', type: '1:1', constraintName: 'fk_orders_customer',
    }]);
  });

  it('puts the FK side first when the edge was drawn from the PK column', () => {
    const [row] = buildERDRelationshipRows(nodes, [edge('e1', 'c', 'id', 'o', 'customer_id')]);

    expect(`${row.fromTable}.${row.fromColumn} → ${row.toTable}.${row.toColumn}`).toBe('orders.customer_id → customers.id');
  });

  it('defaults to 1:N, omits an empty constraint name, and skips edges whose table is gone', () => {
    const rows = buildERDRelationshipRows(nodes, [
      edge('e1', 'o', 'approved_by', 'u', 'id', { label: 'unknown', data: { constraint_name: '' } }),
      edge('e2', 'o', 'customer_id', 'missing', 'id'),
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0].type).toBe('1:N');
    expect(rows[0]).not.toHaveProperty('constraintName');
  });
});

describe('actionsForRequired', () => {
  it('takes back SET NULL of both events, because a required column cannot be emptied', () => {
    expect(actionsForRequired({ on_delete: 'SET NULL', on_update: 'SET NULL' })).toEqual({ on_delete: 'NO ACTION', on_update: 'NO ACTION' });
    expect(actionsForRequired({ on_delete: 'CASCADE', on_update: 'SET NULL' })).toEqual({ on_update: 'NO ACTION' });
    expect(actionsForRequired({ on_delete: 'CASCADE', on_update: 'RESTRICT' })).toEqual({});
  });
});

describe('relationshipEnds', () => {
  it('finds the child by its foreign key, whichever end the line was drawn from', () => {
    for (const line of [edge('e1', 'o', 'customer_id', 'c', 'id'), edge('e1', 'c', 'id', 'o', 'customer_id')]) {
      const ends = relationshipEnds(nodes, line);
      expect([ends?.child.table.name, ends?.child.column?.name]).toEqual(['orders', 'customer_id']);
      expect([ends?.parent.table.name, ends?.parent.column?.name]).toEqual(['customers', 'id']);
    }
  });

  it('gives nothing when one of the tables is gone', () => {
    expect(relationshipEnds(nodes, edge('e1', 'o', 'customer_id', 'gone', 'id'))).toBeNull();
  });
});
