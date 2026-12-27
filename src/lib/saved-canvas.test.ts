import { describe, expect, it } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import type { Entity } from '@/types';
import { isSameCanvas } from './saved-canvas';

const table = (id: string) => ({ id, type: 'entity', position: { x: 10, y: 20 }, data: { id, name: id, columns: [] } }) as unknown as Node<Entity>;
const nodes = [table('users'), table('orders')];
const edges = [{ id: 'r1', source: 'orders', target: 'users' }] as Edge[];

describe('BUG-181 whether the canvas is the saved one', () => {
  it('is the same after a save, and after a table is only selected or measured', () => {
    expect(isSameCanvas({ nodes, edges }, nodes, edges)).toBe(true);
    const selected = nodes.map(node => ({ ...node, selected: true, measured: { width: 200, height: 90 }, position: { ...node.position } }));
    expect(isSameCanvas({ nodes, edges }, selected, [...edges])).toBe(true);
  });

  it.each<[string, Node<Entity>[], Edge[]]>([
    ['a table was edited', [{ ...nodes[0], data: { ...nodes[0].data } }, nodes[1]], edges],
    ['a table was moved', [{ ...nodes[0], position: { x: 11, y: 20 } }, nodes[1]], edges],
    ['a table was added', [...nodes, table('items')], edges],
    ['a table was deleted', [nodes[0]], edges],
    ['a relationship was changed', nodes, [{ ...edges[0], data: { on_delete: 'CASCADE' } }]],
    ['a relationship was deleted', nodes, []],
  ])('is another canvas when %s', (_change, changedNodes, changedEdges) => {
    expect(isSameCanvas({ nodes, edges }, changedNodes, changedEdges)).toBe(false);
  });

  it('is never the saved one before the first save', () => {
    expect(isSameCanvas(null, [], [])).toBe(false);
  });
});
