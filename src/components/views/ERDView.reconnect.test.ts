import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Edge, Node, ReactFlowProps } from '@xyflow/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Renders the canvas once without a DOM runtime and takes the handlers it gives to React Flow.
const flow = vi.hoisted(() => ({ props: null as unknown }));
const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), success: vi.fn() }));
vi.mock('@xyflow/react', async original => ({
  ...await original<typeof import('@xyflow/react')>(),
  ReactFlow: (props: unknown) => { flow.props = props; return null; },
}));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/providers/WorkspaceContext', () => ({ useWorkspace: () => ({ resolvedTheme: 'light' }) }));
vi.mock('@/contexts/AIActionContext', () => ({ useAIAction: () => ({}) }));
vi.mock('@/components/diagram/ERDToolbar', () => ({ ERDToolbar: () => null }));
vi.mock('@/components/diagram/ERDTablePopover', () => ({ ERDTablePopover: () => null }));
vi.mock('@/components/diagram/ERDDBMLDrawer', () => ({ ERDDBMLDrawer: () => null }));

import { ReactFlowProvider } from '@xyflow/react';
import type { Entity } from '@/types';
import { ERDView } from './ERDView';

const setEdges = vi.fn();
const table = (id: string, types: string[]): Node<Entity> => ({
  id, type: 'entity', position: { x: 0, y: 0 },
  data: { id, name: id, x: 0, y: 0, color: '#000', columns: types.map((type, index) => ({ id: `${id}${index}`, name: `c${index}`, type, is_pk: index === 0, is_nullable: false })) },
});
/** The second column of posts refers to the key of users. Both ends sit on the right side of their table. */
const relation: Edge = { id: 'e1', source: 'posts', sourceHandle: 'col-posts1-source', target: 'users', targetHandle: 'col-users0-target-r' };

/** Drags an end of the relationship to this place, on a canvas where the key also has the types in `others` beside it. */
function reconnect(foreignKey: string, key: string, to: Partial<Edge>, others: string[] = []) {
  const props = { nodes: [table('users', [key, ...others]), table('posts', ['BIGINT', foreignKey])], edges: [relation], setEdges };
  renderToStaticMarkup(createElement(ReactFlowProvider, null, createElement(ERDView, props as any)));
  (flow.props as Required<ReactFlowProps>).onReconnect(relation, { ...relation, ...to } as any);
  return setEdges.mock.calls.map(([edges]) => edges.map(({ sourceHandle, targetHandle }: Edge) => `${sourceHandle} ${targetHandle}`));
}

beforeEach(() => { vi.clearAllMocks(); });

describe('BUG-178 moving an end of a relationship', () => {
  it.each([['INT', 'BIGINT'], ['CHAR', 'UUID'], ['BIGINT', 'BIGINT']])('to the other side of the same column keeps %s to %s', (foreignKey, key) => {
    expect(reconnect(foreignKey, key, { targetHandle: 'col-users0-target' })).toEqual([['col-posts1-source col-users0-target']]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('to another column links types of one family', () => {
    expect(reconnect('INT', 'INT', { targetHandle: 'col-users1-target' }, ['BIGINT'])).toEqual([['col-posts1-source col-users1-target']]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('to another column refuses types that do not match', () => {
    expect(reconnect('INT', 'INT', { targetHandle: 'col-users1-target' }, ['UUID'])).toEqual([]);
    expect(toast.error).toHaveBeenCalledExactlyOnceWith('Type Mismatch', { description: 'Cannot reconnect INT to UUID' });
  });
});
