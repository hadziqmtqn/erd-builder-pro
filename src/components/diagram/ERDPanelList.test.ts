import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ERDPanelList } from './ERDPanelList';

const noop = () => {};
const column = (id: string, name: string, is_pk = false) => ({ id, name, type: 'INT', is_pk, is_nullable: false });
const node = (id: string, name: string, ...columns: ReturnType<typeof column>[]) => ({ id, position: { x: 0, y: 0 }, data: { id, name, color: 'red', columns } }) as any;
const nodes = [node('1', 'users', column('u1', 'id', true)), node('2', 'orders', column('o1', 'id', true), column('o2', 'user_id'))];
const edges = [{ id: 'e1', source: '2', target: '1', sourceHandle: 'col-o2-source', targetHandle: 'col-u1-target', label: '1:N' }] as any;
const render = (props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(ERDPanelList, {
  nodes, edges, tab: 'tables', onTabChange: noop, search: '', onSearchChange: noop, activeId: null, onShow: noop, onEdit: noop, onOpenRelationship: noop, onClose: noop, ...props,
}));

describe('ERD-014.3 list in the panel', () => {
  it('has the number of columns of each table, and an edit button only in a file that can be changed', () => {
    expect(render()).toContain('aria-label="orders, 2 columns"');
    expect(render()).toContain('aria-label="Edit table users"');
    expect(render({ onEdit: undefined })).not.toContain('Edit table');
  });

  it('marks the table that it points at, and nothing while none is active', () => {
    expect(render({ activeId: '2' }).match(/aria-current="true"/g)).toHaveLength(1);
    expect(render({ activeId: '2', search: 'email' })).not.toContain('aria-current=');
    expect(render()).not.toContain('aria-current=');
  });

  it('says why it is empty', () => {
    expect(render({ search: 'nothing' })).toContain('No table or column has that name.');
    expect(render({ nodes: [] })).toContain('No tables yet. Add one from the canvas.');
    expect(render({ nodes: [], onEdit: undefined })).toContain('This file has no tables yet.');
  });

  it('lists a relationship from its parent to its child', () => {
    expect(render({ tab: 'relationships' })).toContain('aria-label="users to orders, 1:N, linked by user_id"');
  });

  it('counts only the relationships that it lists', () => {
    const html = render({ tab: 'relationships', edges: [...edges, { ...edges[0], id: 'e2', target: 'gone' }] });
    expect(html.match(/linked by/g)).toHaveLength(1);
    expect(html).toMatch(/Relationships <span[^>]*>1</);
  });
});
