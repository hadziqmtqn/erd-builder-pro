import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the pane without a DOM runtime, each component with its own working state, up to the save of its ERD.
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
const app = vi.hoisted(() => ({ isGuest: false, file: null as any, loadParser: null as (() => Promise<unknown>) | null, saveResource: vi.fn(), apiFetch: vi.fn(), error: vi.fn() }));
vi.mock('@/providers/WorkspaceContext', async original => ({
  ...await original<typeof import('@/providers/WorkspaceContext')>(),
  useWorkspace: () => ({ isGuest: app.isGuest, resolvedTheme: 'light' }),
}));
vi.mock('@/lib/api', () => ({ apiFetch: app.apiFetch }));
vi.mock('@/lib/guest-files', () => ({ findGuestFile: async () => structuredClone(app.file) }));
vi.mock('@/lib/localPersistence', () => ({ localPersistence: { saveResource: app.saveResource } }));
vi.mock('@/lib/dbml-core', async original => {
  const core = await original<typeof import('@/lib/dbml-core')>();
  const load = () => (app.loadParser ?? core.loadDbmlCore)();
  return { ...core, preloadDbmlCore: () => {}, loadDbmlCore: load, isDbmlCoreLoaded: () => !app.loadParser && core.isDbmlCoreLoaded() };
});
vi.mock('sonner', () => ({ toast: { error: app.error, success: vi.fn(), info: vi.fn() } }));

import { ReactFlow } from '@xyflow/react';
import PropertiesPanel from '@/components/PropertiesPanel';
import type { Column, Entity } from '@/types';
import { NotesCompanionPane } from './NotesCompanionPane';

const text = `// My shop, written by hand
Table users {
  id bigint [pk, increment] // never reused
  email varchar(255)
  status varchar(20)

  Indexes {
    (email, \`lower(status)\`) [unique, name: "by_login"] // case does not matter
  }
}

TableGroup people {
  users
}
`;
const column = (id: string, name: string, extra: Partial<Column>): Column => ({ id, name, type: 'VARCHAR', is_pk: false, is_nullable: true, ...extra });
/** The saved ERD. Versions before BUG-173 also saved an index on the columns outside the expression. */
const savedWith = (indexes: Entity['indexes'] = []) => ({
  id: 'e1', uid: 'e1', name: 'Shop', dbml_source: text, relationships: [],
  entities: [{
    id: 'users', name: 'users', x: 0, y: 0, color: '#000', constraints: [], indexes,
    columns: [
      column('c1', 'id', { type: 'BIGINT', is_pk: true, is_nullable: false }),
      column('c2', 'email', { max_length: 255 }),
      column('c3', 'status', { max_length: 20 }),
    ],
  }],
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

/** Opens the ERD next to a Note. The result finds an element of its canvas, as it is after the last change. */
async function openERD(file: ReturnType<typeof savedWith>) {
  app.file = file;
  const pane = mount({ type: NotesCompanionPane, props: { pane: { type: 'erd', uid: 'e1' } } });
  pane();
  await vi.advanceTimersByTimeAsync(0);
  const canvas = mount(mount(pane())().props.children);
  return (type: unknown) => elements(canvas()).find(element => element.type === type)!.props;
}

/** What the pane saves, for a signed-in user and for a guest. The first save also loads the DBML parser. */
async function nextSave() {
  const save = app.isGuest ? app.saveResource : app.apiFetch;
  save.mockClear();
  await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1), { timeout: 60_000, interval: 50 });
  if (app.isGuest) return save.mock.calls[0][0];
  const { dbmlSource, ...rest } = JSON.parse(save.mock.calls[0][1].body);
  return { ...rest, dbml_source: dbmlSource };
}

beforeEach(() => {
  vi.useFakeTimers();
  app.loadParser = null;
  vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} });
  app.apiFetch.mockImplementation(async () => ({ ok: true, json: async () => structuredClone(app.file) }));
});
afterEach(() => {
  expect(app.error).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe.each([['a signed-in user', false], ['a guest', true]])('BUG-173 the ERD next to a Note, saved by %s', (_who, isGuest) => {
  beforeEach(() => { app.isGuest = isGuest; });

  it('keeps the DBML text of the user when a table is moved', async () => {
    const find = await openERD(savedWith());
    find(ReactFlow).onNodesChange([{ type: 'position', id: 'users', position: { x: 900, y: 40 }, dragging: false }]);
    const saved = await nextSave();

    expect(saved.entities[0]).toMatchObject({ x: 900, y: 40 });
    expect(saved.dbml_source).toBe(text);
  }, 60_000);

  it('writes only what changed, also in the next save', async () => {
    const find = await openERD(savedWith());
    const edit = (change: (columns: Column[]) => Column[]) => {
      find(ReactFlow).onNodeClick({}, { id: 'users' });
      const { selectedEntity, onUpdateEntity } = find(PropertiesPanel);
      onUpdateEntity({ ...selectedEntity, columns: change(selectedEntity.columns) });
    };

    edit(columns => [...columns, column('c4', 'age', { type: 'INT' })]);
    const withAge = text.replace('  status varchar(20)\n', '  status varchar(20)\n  age INT\n');
    expect((await nextSave()).dbml_source).toBe(withAge);

    edit(columns => columns.map(item => (item.name === 'email' ? { ...item, name: 'mail' } : item)));
    expect((await nextSave()).dbml_source).toBe(withAge.replace('email varchar(255)', 'mail VARCHAR(255)').replace('(email,', '(mail,'));
  }, 60_000);

  it('saves the canvas when the DBML parser cannot be loaded, and the text with the next change', async () => {
    const find = await openERD(savedWith());
    const edit = (name: string) => {
      find(ReactFlow).onNodeClick({}, { id: 'users' });
      const { selectedEntity, onUpdateEntity } = find(PropertiesPanel);
      onUpdateEntity({ ...selectedEntity, columns: [...selectedEntity.columns, column(name, name, { type: 'INT' })] });
    };

    app.loadParser = () => Promise.reject(new Error('offline'));
    edit('age');
    const saved = await nextSave();
    expect(saved.entities[0].columns.map((item: Column) => item.name)).toEqual(['id', 'email', 'status', 'age']);
    expect(saved.dbml_source).toBe(text);

    app.loadParser = null;
    edit('nick');
    expect((await nextSave()).dbml_source).toBe(text.replace('  status varchar(20)\n', '  status varchar(20)\n  age INT\n  nick INT\n'));
  }, 60_000);

  it('saves once, with the last change, when there are more while the parser loads', async () => {
    const find = await openERD(savedWith());
    let finish = () => {};
    const parser = new Promise<void>(resolve => { finish = resolve; });
    app.loadParser = () => parser;
    for (const x of [500, 900]) {
      find(ReactFlow).onNodesChange([{ type: 'position', id: 'users', position: { x, y: 40 }, dragging: false }]);
      await vi.advanceTimersByTimeAsync(1_000);
    }
    const save = nextSave();
    finish();

    expect((await save).entities[0]).toMatchObject({ x: 900, y: 40 });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(isGuest ? app.saveResource : app.apiFetch).toHaveBeenCalledTimes(1);
  }, 60_000);

  it('saves no index on the columns outside an expression', async () => {
    const find = await openERD(savedWith([{ id: 'i1', entity_id: 'users', name: 'by_login', column_ids: ['c2'], is_unique: true }]));
    find(ReactFlow).onNodesChange([{ type: 'position', id: 'users', position: { x: 900, y: 40 }, dragging: false }]);
    const saved = await nextSave();

    expect(saved.entities[0].indexes).toEqual([]);
    expect(saved.dbml_source).toBe(text);
  }, 60_000);
});
