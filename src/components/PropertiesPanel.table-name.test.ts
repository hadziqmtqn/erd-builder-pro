import { act, Children, createElement as h, isValidElement, useEffect, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mounts the real workspace with the real React, but without a DOM: nothing below draws an element. The tests use the
// fields and buttons that the table editor returns, and read the canvas and the file of a guest.
const app = vi.hoisted(() => ({ file: {} as any, error: vi.fn() }));
vi.mock('@/lib/localPersistence', () => ({
  setDraftOwner: () => {},
  localPersistence: new Proxy({}, {
    get: (_, method: string) => async (value: any) => {
      if (method === 'saveResource') app.file = structuredClone(value);
      if (method === 'getResource') return structuredClone(app.file);
      return method === 'getAllResources' && value === 'erd' ? [structuredClone(app.file)] : [];
    },
  }),
}));
vi.mock('@/lib/api', async original => ({
  ...await original<typeof import('@/lib/api')>(),
  apiFetch: async () => Response.json({ data: [], total: 0 }),
}));
const auth = vi.hoisted(() => ({ isAuthenticated: true, isGuest: true, user: { id: 'guest', email: 'guest@example.com' } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('@/components/pages/NotesPage', () => ({ NotesPage: () => null }));
vi.mock('@/components/pages/DashboardPage', () => ({ DashboardPage: () => null }));
vi.mock('@/components/pages/FlowchartPage', () => ({ FlowchartPage: () => null }));
vi.mock('sonner', () => ({ toast: Object.assign(() => {}, { error: app.error, success() {}, info() {}, warning() {}, dismiss() {} }) }));

import { ReactFlowProvider, useStoreApi } from '@xyflow/react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { ERDTablePopover } from '@/components/diagram/ERDTablePopover';
import { useERDCanvas } from '@/contexts/ERDCanvasContext';
import { loadDbmlCore } from '@/lib/dbml-core';
import { useWorkspace, WorkspaceProvider } from '@/providers/WorkspaceProvider';
import type { Entity } from '@/types';
import PropertiesPanel from './PropertiesPanel';

const table = (id: string, name: string, ...columns: string[]): Entity => ({
  id, name, x: 0, y: 0, color: '#000', constraints: [], indexes: [],
  columns: columns.map((column, index) => ({ id: column, name: column, type: 'VARCHAR', is_pk: false, is_nullable: true, sort_order: index })),
});
/** `posts(title* body)`: the tables, with a `*` after the columns of the primary key. */
const describeTables = (tables: Entity[]) => tables
  .map(({ name, columns }) => `${name}(${columns.map(column => column.name + (column.is_pk ? '*' : '')).join(' ')})`).join(' ');

function elements(node: ReactNode): ReactElement<any>[] {
  const found: ReactElement<any>[] = [];
  Children.forEach(node, child => {
    if (isValidElement<{ children?: ReactNode }>(child)) found.push(child, ...elements(child.props.children));
  });
  return found;
}
/** Runs a component with its hooks. It is not drawn: the result is the elements that it returns. */
const run = ({ type, props }: ReactElement<any>) => elements((type as (props: object) => ReactNode)(props));

const page = {} as { workspace: ReturnType<typeof useWorkspace>; tables: Entity[]; editor: ReactElement<any>[] };
/** Like the ERD page: the canvas, and the open editor of the table `t2`. */
function Page() {
  const { nodes } = useERDCanvas();
  const flow = useStoreApi();
  useEffect(() => flow.getState().setNodes(nodes), [flow, nodes]);
  Object.assign(page, { workspace: useWorkspace(), tables: nodes.map(({ data }) => data) });
  const entity = page.tables.find(({ id }) => id === 't2');
  return entity ? h(Popover, { entity }) : null;
}
function Popover({ entity }: { entity: Entity }) {
  const popover = run(h(ERDTablePopover, { entity, floating: null, onTogglePin() {}, onClose() {}, onBackToExplorer() {} }));
  const { key, props } = popover.find(({ type }) => type === PropertiesPanel)!;
  return h(Editor, { key, ...props });
}
function Editor(props: ComponentProps<typeof PropertiesPanel>) {
  page.editor = run(h(PropertiesPanel, props));
  return null;
}

/** Lets time pass. React renders every 10 ms, as it would between two events. */
async function wait(ms: number) {
  for (let passed = 0; passed < ms; passed += 10) await act(() => vi.advanceTimersByTimeAsync(10));
}
const step = (action: () => unknown) => act(async () => { await action(); });

let root: Root;
/** Opens an ERD with these tables. */
async function open(...entities: Entity[]) {
  app.file = { type: 'erd', id: 'shop', uid: 'shop', name: 'Shop', entities, relationships: [] };
  const noElement = { nodeType: 1, tagName: 'DIV', addEventListener() {}, removeEventListener() {}, ownerDocument: document };
  root = createRoot(noElement as unknown as HTMLElement);
  await step(() => root.render(h(MemoryRouter, { initialEntries: ['/diagrams/shop'], children: h(ReactFlowProvider, null,
    h(WorkspaceProvider, { isPublicView: false, publicData: null, handleLogout: async () => {}, children: h(Page) })) })));
  await wait(1000);
  expect(describeTables(page.tables)).toBe(describeTables(entities));
}
/** Waits until everything is saved. The canvas and the file, as a reload shows it, have these tables then. */
async function expectSaved(tables: string) {
  await wait(3000);
  expect({ canvas: describeTables(page.tables), file: describeTables(app.file.entities) }).toEqual({ canvas: tables, file: tables });
}

const tableName = () => page.editor.find(({ props }) => props['data-table-name-input'])!.props;
const inRow = (id: string, matches: (props: any) => boolean) =>
  elements(page.editor.find(({ props }) => props['data-column-id'] === id)).find(({ props }) => matches(props))!.props;
/** Types a name in a field and leaves the field. */
async function type(field: () => any, value: string) {
  await step(() => field().onChange({ target: { value } }));
  await step(() => field().onBlur({ target: { value } }));
}
const renameTable = (name: string) => type(tableName, name);
const renameColumn = (id: string, name: string) => type(() => inRow(id, props => props.placeholder === 'Column name'), name);
const toggleKey = (id: string) => step(() => inRow(id, props => props['aria-label']?.startsWith('Primary key')).onClick());

beforeEach(async () => {
  await loadDbmlCore();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  const storage = () => ({ getItem: () => null, setItem() {}, removeItem() {} });
  const element = { classList: { add() {}, remove() {} } };
  const globals = {
    IS_REACT_ACT_ENVIRONMENT: true, localStorage: storage(), sessionStorage: storage(), navigator: { onLine: true },
    document: Object.assign(new EventTarget(), { visibilityState: 'visible', querySelector: () => null, documentElement: element, body: element }),
    window: Object.assign(new EventTarget(), {
      location: { pathname: '/', search: '', href: 'https://app.test/' }, HTMLIFrameElement: class {},
      matchMedia: () => Object.assign(new EventTarget(), { matches: false }),
    }),
  };
  for (const [name, value] of Object.entries(globals)) vi.stubGlobal(name, value);
});
afterEach(async () => {
  await step(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  app.error.mockClear();
});

const users = table('t1', 'users', 'email');
const posts = table('t2', 'posts', 'title', 'body');

describe('BUG-176 a table name that another table has', () => {
  it('goes back to the name on the canvas, with one message', async () => {
    await open(users, posts);
    await renameTable(' Users ');
    await expectSaved('users(email) posts(title body)');
    expect(tableName().value).toBe('posts');
    expect(app.error.mock.calls).toEqual([['Duplicate Table Name', { description: 'A table with the name "Users" already exists.' }]]);
  });

  it('does not stop a text edit after it', async () => {
    await open(users, posts);
    await renameTable('users');
    await renameColumn('title', 'heading');
    await expectSaved('users(email) posts(heading body)');
  });

  it('does not stop an edit with a button after it', async () => {
    await open(users, posts);
    await renameTable('users');
    await toggleKey('title');
    await expectSaved('users(email) posts(title* body)');
    expect(app.error).toHaveBeenCalledTimes(1);
  });

  it('does not undo the next edits when another table changes', async () => {
    await open(users, posts);
    await renameTable('users');
    await toggleKey('title');
    await wait(3000);
    await step(() => page.workspace.handleEntityUpdate(table('t1', 'users', 'mail'), { immediate: true }));
    await expectSaved('users(mail) posts(title* body)');
  });

  it('leaves an edit alone that still waited to be sent', async () => {
    await open(users, posts);
    await toggleKey('title');
    await renameTable('users');
    expect(tableName().value).toBe('posts');
    await expectSaved('users(email) posts(title* body)');
  });

  it('does not lock tables that have the same name in the file already', async () => {
    await open(users, { ...posts, name: 'users' });
    await toggleKey('title');
    await expectSaved('users(email) users(title* body)');

    await renameTable('posts');
    await expectSaved('users(email) posts(title* body)');
    expect(app.error).not.toHaveBeenCalled();
  });

  it('is refused by the canvas too, and then nothing is saved', async () => {
    await open(users, posts);
    await step(() => page.workspace.handleEntityUpdate(table('t2', 'users', 'title'), { immediate: true }));
    await expectSaved('users(email) posts(title body)');
    expect(page.workspace.canUndo).toBe(false);
    expect(app.error).toHaveBeenCalledTimes(1);
  });
});
