import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Edge, Node, ReactFlowProps } from '@xyflow/react';
import { afterEach, expect, it, vi } from 'vitest';

// Renders the canvas once without a DOM runtime and takes what it gives to React Flow and to the comment window.
const canvas = vi.hoisted(() => ({ flow: null as unknown, prepareComment: async (_anchor: { type: string; id: string }) => {} }));
const workspace = vi.hoisted(() => ({ resolvedTheme: 'light', isLocalSaving: true, flushPendingSaves: vi.fn(async () => {}), syncDrafts: vi.fn(async () => {}) }));
const drawn = () => canvas.flow as Required<ReactFlowProps>;
vi.mock('@xyflow/react', async original => ({
  ...await original<typeof import('@xyflow/react')>(),
  ReactFlow: (props: unknown) => { canvas.flow = props; return null; },
  useReactFlow: () => ({ getNodes: () => drawn().nodes, getEdges: () => drawn().edges, getViewport: () => ({ x: 0, y: 0, zoom: 1 }) }),
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }));
vi.mock('@/providers/WorkspaceContext', () => ({ useWorkspace: () => workspace }));
vi.mock('@/contexts/AIActionContext', () => ({ useAIAction: () => ({}) }));
vi.mock('@/components/diagram/ERDComments', async original => ({
  ...await original<typeof import('@/components/diagram/ERDComments')>(),
  PrepareCommentAnchor: ({ prepare }: { prepare: typeof canvas.prepareComment }) => { canvas.prepareComment = prepare; return null; },
}));
vi.mock('@/components/diagram/ERDToolbar', () => ({ ERDToolbar: () => null }));
vi.mock('@/components/diagram/ERDTablePopover', () => ({ ERDTablePopover: () => null }));
vi.mock('@/components/diagram/ERDDBMLDrawer', () => ({ ERDDBMLDrawer: () => null }));

import { ReactFlowProvider } from '@xyflow/react';
import type { Entity } from '@/types';
import { ERDView } from './ERDView';

const table = (id: string): Node<Entity> => ({ id, type: 'entity', position: { x: 0, y: 0 }, data: { id, name: id, x: 0, y: 0, color: '#000', columns: [] } });
const nodes = [table('users'), table('posts')];
const relation: Edge = { id: 'e1', source: 'posts', target: 'users' };
function openCanvas() {
  const saveDiagram = vi.fn(async (_nodes: Node<Entity>[], _edges: Edge[]) => {});
  renderToStaticMarkup(createElement(ReactFlowProvider, null, createElement(ERDView, { nodes, edges: [relation], saveDiagram } as any)));
  return saveDiagram;
}

afterEach(() => vi.unstubAllGlobals());

it('BUG-181 saves the relationships of the canvas after a drag, so the auto-save sees that they are written', () => {
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => callback());
  const saveDiagram = openCanvas();
  expect(drawn().edges[0]).not.toBe(relation);
  drawn().onNodeDragStop({} as any, nodes[0], nodes);
  const [savedNodes, savedEdges] = saveDiagram.mock.calls[0];
  expect(savedEdges[0]).toBe(relation);
  expect(savedNodes.map(node => node.data)).toEqual(nodes.map(node => node.data));
});

it('BUG-181 has the auto-save write a waiting edit before a comment starts, so the edit is not saved twice', async () => {
  const saveDiagram = openCanvas();
  await canvas.prepareComment({ type: 'table', id: 'users' });
  expect(workspace.flushPendingSaves).toHaveBeenCalledOnce();
  expect(workspace.syncDrafts).toHaveBeenCalledOnce();
  expect(saveDiagram).not.toHaveBeenCalled();
});
