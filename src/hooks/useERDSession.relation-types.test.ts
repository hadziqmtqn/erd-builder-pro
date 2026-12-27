import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the canvas hook without a DOM runtime, with its own working state.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0 }));
const react = vi.hoisted(() => ({
  useState: (initial: unknown) => {
    const { slots } = hooks;
    const index = hooks.cursor++;
    if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
    return [slots[index], (next: unknown) => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }];
  },
  useRef: (current: unknown) => hooks.slots[hooks.cursor++] ??= { current },
  useCallback: (callback: unknown) => callback,
  useEffect: () => {},
}));
const toast = vi.hoisted(() => ({ error: vi.fn(), warning: vi.fn(), info: vi.fn(), success: vi.fn() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), ...react }));
vi.mock('@xyflow/react', async original => ({
  ...await original<typeof import('@xyflow/react')>(),
  useNodesState: (initial: unknown) => [...react.useState(initial), vi.fn()],
  useEdgesState: (initial: unknown) => [...react.useState(initial), vi.fn()],
  useReactFlow: () => ({ setViewport: vi.fn(), getNodes: () => [], getEdges: () => [] }),
}));
vi.mock('sonner', () => ({ toast }));
vi.mock('./useERDHistoryShortcuts', () => ({ useERDHistoryShortcuts: () => {} }));
vi.mock('@/contexts/FileSessionContext', () => ({ useEditorActive: () => () => true }));

import { parseSQLToERD } from '../lib/sqlParser';
import type { Entity } from '../types';
import { useERDSession } from './useERDSession';

const session = () => {
  hooks.cursor = 0;
  return useERDSession(false, true, true, () => {});
};

/** A canvas imported from SQL: posts and comments refer to users. */
function open(foreignKey: string, key: string) {
  const canvas = parseSQLToERD(`
    CREATE TABLE users (id ${key} PRIMARY KEY, name VARCHAR(50));
    CREATE TABLE posts (id BIGINT PRIMARY KEY, user_id ${foreignKey}, title VARCHAR(50), FOREIGN KEY (user_id) REFERENCES users (id));
    CREATE TABLE comments (id BIGINT PRIMARY KEY, user_id ${foreignKey}, FOREIGN KEY (user_id) REFERENCES users (id));`);
  session().setNodes(canvas.nodes);
  session().setEdges(canvas.edges);
  expect(session().edges).toHaveLength(2);
}

const table = (name: string) => session().nodes.find(node => node.data.name === name)!.data;
const withType = (name: string, column: string, type: string): Entity => ({
  ...table(name), columns: table(name).columns.map(item => item.name === column ? { ...item, type } : item),
});

/** What the table editor does with a changed table. Returns the tables that still refer to users. */
function edit(entity: Entity) {
  session().updateEntity(entity);
  vi.runAllTimers();
  return session().edges.map(edge => session().nodes.find(node => node.id === edge.source)!.data.name);
}

function draw(foreignKey: string, key: string) {
  const column = (id: string, type: string) => ({ id, name: id, type, is_pk: id === 'key', is_nullable: false });
  const node = (id: string, type: string) => ({
    id, type: 'entity', position: { x: 0, y: 0 }, data: { id, name: id, x: 0, y: 0, color: '#000', columns: [column(id === 'users' ? 'key' : 'user_id', type)] },
  });
  session().setNodes([node('users', key), node('posts', foreignKey)]);
  session().onConnect({ source: 'posts', sourceHandle: 'col-user_id-source', target: 'users', targetHandle: 'col-key-target' });
  return session().edges.length === 1;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  hooks.slots = [];
});
afterEach(() => { vi.useRealTimers(); });

describe('BUG-178 the relationships of an edited table', () => {
  const edits: [string, () => Entity][] = [
    ['a comment', () => ({ ...table('posts'), comment: 'Articles' })],
    ['the name', () => ({ ...table('posts'), name: 'posts_archive' })],
    ['a new column', () => ({ ...table('posts'), columns: [...table('posts').columns, { id: 'slug', name: 'slug', type: 'TEXT', is_pk: false, is_nullable: true }] })],
    ['the type of another column', () => withType('posts', 'title', 'TEXT')],
    ['the table it refers to', () => ({ ...table('users'), comment: 'People' })],
  ];

  describe.each([['INT', 'BIGINT'], ['CHAR(36)', 'UUID']])('%s to %s', (foreignKey, key) => {
    it.each(edits)('stay after editing %s', (_what, edited) => {
      open(foreignKey, key);
      expect(edit(edited())).toHaveLength(2);
      expect(toast.warning).not.toHaveBeenCalled();
    });
  });

  it.each(['BIGINT', 'INTEGER', 'BIGSERIAL'])('stay when the primary key changes from INT to %s', type => {
    open('INT', 'INT');
    expect(edit(withType('users', 'id', type))).toHaveLength(2);
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it.each(['TEXT', 'BIGINT', 'UUID'])('stay when a column that already differed from UUID changes from CHAR to %s', type => {
    open('CHAR(36)', 'UUID');
    expect(edit(withType('posts', 'user_id', type))).toHaveLength(2);
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('go when the edit makes the types different, and only those', () => {
    open('BIGINT', 'BIGINT');
    expect(edit(withType('posts', 'user_id', 'UUID'))).toEqual(['comments']);
    expect(toast.warning).toHaveBeenCalledExactlyOnceWith('Relations Removed', expect.anything());
  });

  it('of a table to itself are judged by both columns before and after the edit', () => {
    const canvas = parseSQLToERD('CREATE TABLE staff (id BIGINT PRIMARY KEY, manager_id INT, FOREIGN KEY (manager_id) REFERENCES staff (id));');
    session().setNodes(canvas.nodes);
    session().setEdges(canvas.edges);

    expect(edit({ ...table('staff'), columns: table('staff').columns.map(item => ({ ...item, type: 'UUID' })) })).toEqual(['staff']);
    expect(edit(withType('staff', 'manager_id', 'TEXT'))).toEqual([]);
  });

  it('go together when the primary key changes to another kind of type', () => {
    open('INT', 'BIGINT');
    expect(edit(withType('users', 'id', 'UUID'))).toEqual([]);
    expect(toast.warning).toHaveBeenCalledExactlyOnceWith('Relations Removed', expect.anything());
  });
});

describe('BUG-178 drawing a relationship', () => {
  it.each([
    ['INT', 'BIGINT'], ['INTEGER', 'INT'], ['BIGINT', 'BIGSERIAL'], ['VARCHAR', 'CHAR'], ['TEXT', 'VARCHAR'],
    ['NUMERIC', 'DECIMAL'], ['DATETIME', 'TIMESTAMP'], ['ENUM', 'ENUM'], ['UUID', 'UUID'],
  ])('links %s to %s', (foreignKey, key) => {
    expect(draw(foreignKey, key)).toBe(true);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each([['CHAR', 'UUID'], ['TEXT', 'INT'], ['TINYINT', 'BIGINT']])('refuses %s to %s', (foreignKey, key) => {
    expect(draw(foreignKey, key)).toBe(false);
    expect(toast.error).toHaveBeenCalledExactlyOnceWith('Type Mismatch', expect.objectContaining({
      description: `Cannot connect ${foreignKey} to ${key}. Relationships must have matching data types.`,
    }));
  });
});
