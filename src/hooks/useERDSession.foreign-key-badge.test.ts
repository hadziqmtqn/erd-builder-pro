import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the hook without a DOM runtime like useERDSession.viewport.test.ts, but with working state and effects:
// the foreign key marks are set by an effect that depends on the relationships.
const hooks = vi.hoisted(() => ({
  slots: [] as any[], cursor: 0, dirty: false, effects: [] as (() => void)[],
}));
const react = vi.hoisted(() => ({
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) {
      const slot = { value: typeof initial === 'function' ? initial() : initial, set: (_next: unknown) => {} };
      slot.set = next => {
        const value = typeof next === 'function' ? next(slot.value) : next;
        if (Object.is(value, slot.value)) return;
        slot.value = value;
        hooks.dirty = true;
      };
      hooks.slots[index] = slot;
    }
    return [hooks.slots[index].value, hooks.slots[index].set];
  },
  useRef: (current: unknown) => hooks.slots[hooks.cursor++] ??= { current },
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void, deps?: unknown[]) => {
    const index = hooks.cursor++;
    const previous = hooks.slots[index] as unknown[] | undefined;
    // Callbacks are not memoized here, so only the values in the dependency list decide.
    const values = deps?.filter(dep => typeof dep !== 'function');
    if (previous && values && values.every((value, i) => Object.is(value, previous[i]))) return;
    hooks.slots[index] = values ?? [];
    hooks.effects.push(effect);
  },
}));
const server = vi.hoisted(() => ({ diagram: null as unknown }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), ...react }));
vi.mock('@xyflow/react', async original => {
  const flow = await original<typeof import('@xyflow/react')>();
  return {
    ...flow,
    useNodesState: (initial: Node[]) => {
      const [nodes, setNodes] = react.useState(initial) as [Node[], (update: (nodes: Node[]) => Node[]) => void];
      return [nodes, setNodes, (changes: NodeChange[]) => setNodes(current => flow.applyNodeChanges(changes, current))];
    },
    useEdgesState: (initial: Edge[]) => {
      const [edges, setEdges] = react.useState(initial) as [Edge[], (update: (edges: Edge[]) => Edge[]) => void];
      return [edges, setEdges, (changes: EdgeChange[]) => setEdges(current => flow.applyEdgeChanges(changes, current))];
    },
    useReactFlow: () => ({ setViewport: vi.fn(), getNodes: () => [], getEdges: () => [] }),
  };
});
vi.mock('./useERDHistoryShortcuts', () => ({ useERDHistoryShortcuts: () => {} }));
vi.mock('@/contexts/FileSessionContext', () => ({ useEditorActive: () => () => true }));
vi.mock('../lib/localPersistence', () => ({ localPersistence: {
  getDraft: async () => null,
  getResource: async () => null,
  getAllResources: async () => [],
} }));

import type { Edge, EdgeChange, Node, NodeChange } from '@xyflow/react';
import type { Column, Entity } from '../types';
import { generateGoravelModel } from '../lib/sql-generator';
import { generateErdSVG } from '../lib/generateErdSVG';
import { useERDSession } from './useERDSession';

type Session = ReturnType<typeof useERDSession>;

function render(): Session {
  for (let pass = 0; pass < 20; pass++) {
    hooks.cursor = 0;
    hooks.dirty = false;
    const session = useERDSession(false, false, true, () => {});
    for (const effect of hooks.effects.splice(0)) effect();
    if (!hooks.dirty) return session;
  }
  throw new Error('The hook keeps updating its own state');
}

const column = (id: string, extra: Partial<Column> = {}): Column =>
  ({ id, name: id, type: 'INT', is_pk: false, is_nullable: false, ...extra }) as Column;
const table = (id: string, x: number, columns: Column[]) => ({ id, name: id, x, y: 0, color: '#666', columns });

/** The diagram as the API returns it: relationships, but no foreign key marks on the columns. */
const diagram = (orderColumns: Column[] = []) => ({
  id: 4, uid: 'erd-1', name: 'Shop', viewport_x: 0, viewport_y: 0, viewport_zoom: 1,
  entities: [
    table('customers', 0, [column('id', { is_pk: true })]),
    table('orders', 400, [column('order_id', { is_pk: true }), column('customer_id'), ...orderColumns]),
  ],
  relationships: [{
    id: 'rel-1', source_entity_id: 'orders', source_column_id: 'customer_id',
    target_entity_id: 'customers', target_column_id: 'id', type: 'one-to-many',
  }],
});

const foreignKeys = (nodes: Node<Entity>[]) =>
  nodes.flatMap(node => node.data.columns.filter(col => col._is_fk).map(col => `${node.id}.${col.id}`));
const orders = (session: Session) => session.nodes.find(node => node.id === 'orders')!;

async function open() {
  await render().handleDiagramSelect('erd-1', vi.fn());
  return render();
}

/** What refreshActiveDocument does for Load latest, a changed Project role and Restore version. */
async function reload(session: Session) {
  await session.handleDiagramSelect('erd-1', vi.fn(), { silent: true, force: true });
  return render();
}

beforeEach(() => {
  hooks.slots = [];
  hooks.effects = [];
  server.diagram = diagram();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(server.diagram)));
  vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal('sessionStorage', { getItem: () => null });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
});

afterEach(() => { vi.unstubAllGlobals(); });

describe('BUG-169 FK badge of an open diagram', () => {
  it('stays when the diagram is reloaded in place with the same relationships', async () => {
    let session = await open();
    expect(foreignKeys(session.nodes)).toEqual(['orders.customer_id']);

    server.diagram = diagram([column('note')]);
    session = await reload(session);

    expect(orders(session).data.columns.map(col => col.id)).toEqual(['order_id', 'customer_id', 'note']);
    expect(foreignKeys(session.nodes)).toEqual(['orders.customer_id']);
  });

  it('keeps the exports right after the reload', async () => {
    const session = await reload(await open());
    expect(generateErdSVG(session.nodes, session.edges, 'light')).toContain('>FK<');
    expect(generateGoravelModel(orders(session).data)).not.toMatch(/customer_?id/i);
  });

  it('is right in the first canvas the reload draws, before any effect runs', async () => {
    const session = await open();
    await session.handleDiagramSelect('erd-1', vi.fn(), { silent: true, force: true });
    hooks.cursor = 0;
    expect(foreignKeys(useERDSession(false, false, true, () => {}).nodes)).toEqual(['orders.customer_id']);
  });

  it('goes away when the relationship is gone after the reload', async () => {
    const session = await open();
    server.diagram = { ...diagram(), relationships: [] };
    expect(foreignKeys((await reload(session)).nodes)).toEqual([]);
  });

  it('follows the primary key of an edited column, because a primary key never shows the badge', async () => {
    let session = await open();
    const setPrimaryKey = (isPrimaryKey: boolean) => {
      const { data } = orders(session);
      session.updateEntity({
        ...data, columns: data.columns.map(col => col.id === 'customer_id' ? { ...col, is_pk: isPrimaryKey } : col),
      });
      session = render();
    };
    setPrimaryKey(true);
    expect(session.edges).toHaveLength(1);
    expect(foreignKeys(session.nodes)).toEqual([]);
    setPrimaryKey(false);
    expect(foreignKeys(session.nodes)).toEqual(['orders.customer_id']);
  });

  it('does not update the tables again while one is dragged or a relationship is selected', async () => {
    let session = await open();
    for (const x of [420, 460, 500]) {
      const customers = session.nodes[0];
      session.onNodesChange([{ type: 'position', id: 'orders', position: { x, y: 40 }, dragging: true }]);
      session = render();
      expect(session.nodes[0]).toBe(customers);
      expect(orders(session).position).toEqual({ x, y: 40 });
    }
    const before = session.nodes;
    session.onEdgesChange([{ type: 'select', id: 'rel-1', selected: true }]);
    session = render();
    expect(session.edges[0].selected).toBe(true);
    expect(session.nodes).toBe(before);
  });
});
