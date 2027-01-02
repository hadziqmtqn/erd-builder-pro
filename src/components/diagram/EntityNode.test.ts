import { ReactFlowProvider } from '@xyflow/react';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EntityNodeProvider } from '@/contexts/EntityNodeContext';
import { ActiveColumnsContext, createActiveColumns } from '@/contexts/ERDPanelContext';
import EntityNode from './EntityNode';

const column = (id: string, more = {}) => ({ id, name: id, type: 'INT', is_pk: false, is_nullable: false, ...more });
const data = { id: 't1', name: 'orders', x: 0, y: 0, color: '#6366f1', columns: [column('id', { is_pk: true }), column('unit price', { type: 'DECIMAL', numeric_precision: 12, numeric_scale: 2 })] };

function render({ isReadOnly = false, isConnectable = true, active = [] as string[] } = {}) {
  const columns = createActiveColumns();
  columns.set(active.map(columnId => ({ tableId: 't1', columnId })));
  const node = h(EntityNode as any, { id: 't1', data, type: 'entity', selected: false, isConnectable });
  return renderToStaticMarkup(h(ReactFlowProvider, null,
    h(EntityNodeProvider, { value: { isReadOnly, sourceType: undefined, setSelectedNodeId: () => {} } },
      h(ActiveColumnsContext.Provider, { value: columns }, node))));
}
const handles = (html: string): string[] => html.match(/<div data-handleid[^>]*>/g) ?? [];
/** The class of React Flow, not the variants that look for it. */
const isConnectable = (handle: string) => / connectable /.test(handle);

describe('ERD-014.3 a table on the canvas', () => {
  it('shows the length of a type', () => {
    expect(render()).toContain('decimal(12,2)');
  });

  it('has four connection points per column, hidden until their row is pointed at', () => {
    const points = handles(render());
    expect(points).toHaveLength(8);
    expect(points.every(point => isConnectable(point) && point.includes(' opacity-0 '))).toBe(true);
  });

  it('never shows them in a file that cannot be changed', () => {
    const points = handles(render({ isReadOnly: true, isConnectable: false }));
    expect(points).toHaveLength(8);
    expect(points.some(isConnectable)).toBe(false);
  });

  it('marks only the column that the panel is about', () => {
    const rows = (active: string[]) => render({ active }).match(/class="erd-column-row[^"]*"/g)!.map(row => / bg-info\/15( |")/.test(row));
    expect(rows([])).toEqual([false, false]);
    expect(rows(['unit price'])).toEqual([false, true]);
  });

  it('has a menu only in a file that can be changed', () => {
    expect(render()).toContain('aria-label="Table actions: orders"');
    expect(render({ isReadOnly: true })).not.toContain('Table actions');
  });
});
