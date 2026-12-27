import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Runs the pane without a DOM runtime, each component with its own working state.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0 }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const { slots } = hooks;
    const index = hooks.cursor++;
    if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
    return [slots[index], (next: unknown) => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }];
  },
  useRef: (current: unknown) => hooks.slots[hooks.cursor++] ??= { current },
  useMemo: (create: () => unknown) => create(),
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => unknown) => { hooks.slots[hooks.cursor++] ??= { cleanUp: effect() }; },
}));
const apiFetch = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn() }));
vi.mock('@/providers/WorkspaceContext', () => ({ useWorkspace: () => ({ isGuest: false, resolvedTheme: 'light' }) }));
vi.mock('@/lib/api', () => ({ apiFetch }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/components/PropertiesPanel', () => ({ default: () => null }));

import { ReactFlow, type Edge } from '@xyflow/react';
import { NotesCompanionPane } from './NotesCompanionPane';

const column = (id: string, type: string, is_pk = false) => ({ id, name: id, type, is_pk, is_nullable: false });
const table = (id: string, x: number, columns: unknown[]) => ({ id, name: id, x, y: 0, color: '#000', columns });
/** The ERD as the API returns it. The relationship of posts to users links two types. */
const diagram = (foreignKey: string, key: string) => ({
  id: 'e1', uid: 'e1', name: 'Shop',
  entities: [table('posts', 0, [column('user_id', foreignKey), column('editor_id', foreignKey)]), table('users', 600, [column('key', key, true)])],
  relationships: [{ id: 'r1', source_entity_id: 'posts', source_column_id: 'user_id', target_entity_id: 'users', target_column_id: 'key' }],
});

function elements(node: ReactNode): ReactElement<any>[] {
  const found: ReactElement<any>[] = [];
  Children.forEach(node, child => {
    if (isValidElement<{ children?: ReactNode }>(child)) found.push(child, ...elements(child.props.children));
  });
  return found;
}

/** A component with its own working state. Each call renders it again. */
function mount({ type, props }: { type: unknown; props: object }) {
  const slots: unknown[] = [];
  return () => {
    Object.assign(hooks, { slots, cursor: 0 });
    return (type as (props: object) => ReactElement<any>)(props);
  };
}

/** Opens the ERD next to a Note. The result reads the canvas as it is after the last change. */
async function open(document: ReturnType<typeof diagram>) {
  apiFetch.mockResolvedValue(Response.json(document));
  const pane = mount({ type: NotesCompanionPane, props: { pane: { type: 'erd', uid: 'e1' } } });
  pane();
  await vi.advanceTimersByTimeAsync(0);
  const canvas = mount(mount(pane())().props.children);
  return () => elements(canvas()).find(element => element.type === ReactFlow)!.props as { edges: Edge[]; onReconnect: (edge: Edge, connection: Partial<Edge>) => void };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {}, setTimeout });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([['INT', 'BIGINT'], ['CHAR', 'UUID'], ['BIGINT', 'BIGINT']])('BUG-178 moves an end of a relationship from %s to %s to the other side of the same column', async (foreignKey, key) => {
  const canvas = await open(diagram(foreignKey, key));
  const [edge] = canvas().edges;
  expect(edge.targetHandle).toBe('col-key-target');

  canvas().onReconnect(edge, { ...edge, targetHandle: 'col-key-target-r' });

  expect(toast.error).not.toHaveBeenCalled();
  expect(canvas().edges).toMatchObject([{ sourceHandle: 'col-user_id-source', targetHandle: 'col-key-target-r' }]);
});

it('BUG-178 still keeps the relationship on its columns', async () => {
  const canvas = await open(diagram('INT', 'INT'));
  const [edge] = canvas().edges;

  canvas().onReconnect(edge, { ...edge, sourceHandle: 'col-editor_id-source' });

  expect(toast.info).toHaveBeenCalledExactlyOnceWith('Only the connector position can be changed');
  expect(canvas().edges).toMatchObject([{ sourceHandle: 'col-user_id-source' }]);
});
