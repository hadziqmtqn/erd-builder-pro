import { act, createElement as h, Fragment, useEffect, useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Mounts the real workspace with the real React, but without a DOM: nothing below draws an element, so React only
// needs an object to attach to. The browser's storage and the server are kept in memory, with some delay.
const disk = vi.hoisted(() => ({ drafts: new Map<string, any>(), files: {} as Record<string, any>, isFull: false, delay: 1 }));
const server = vi.hoisted(() => ({ files: {} as Record<string, any>, saves: [] as { uid: string; entities: any[]; relationships: any[]; viewport: any }[], delay: 0, auth: {} as any }));
const sleep = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms); });

vi.mock('@/lib/localPersistence', async () => {
  const { draftLineage } = await import('@/lib/draft-lineage');
  const draftKey = (type: string, id: string) => `${type}:${id}`;
  const store: Record<string, (...args: any[]) => unknown> = {
    getDraft: (type: string, id: string) => disk.drafts.get(draftKey(type, id)),
    saveDraft: (type: string, id: string, data: string, isPending: boolean, base: any, updatedAt: number) => {
      if (disk.isFull) throw new Error('No space left');
      const key = draftKey(type, id);
      disk.drafts.set(key, { type, id, data, sync_pending: isPending, updated_at: updatedAt, ...draftLineage(disk.drafts.get(key), base, updatedAt) });
    },
    getAllPendingSyncs: () => [...disk.drafts.values()].filter(draft => draft.sync_pending),
    markSynced: (sent: any, version: number) => {
      const draft = disk.drafts.get(draftKey(sent.type, sent.id));
      Object.assign(draft, { base_version: version, sync_pending: draft.updated_at !== sent.updated_at });
    },
    getResource: (id: string) => disk.files[id],
    getAllResources: (type: string) => Object.values(disk.files).filter(file => file.type === type),
    saveResource: (file: any) => {
      if (disk.isFull) throw new Error('No space left');
      disk.files[file.id] = file;
    },
  };
  return {
    setDraftOwner: () => {},
    localPersistence: new Proxy({}, {
      get: (_, name: string) => async (...args: any[]) => {
        await sleep(disk.delay);
        return structuredClone(await store[name]?.(...structuredClone(args)));
      },
    }),
  };
});
vi.mock('@/lib/api', async original => ({
  ...await original<typeof import('@/lib/api')>(),
  apiFetch: async (path: string, init?: RequestInit) => {
    await sleep(server.delay);
    const [, uid] = path.match(/^\/api\/(?:diagrams|notes)(?:\/save)?\/([^/?]+)$/) ?? [];
    if (!uid) return Response.json(path.includes('/events') ? null : { data: [], total: 0 }, { status: path.includes('/events') ? 404 : 200 });
    if (init?.method === 'POST') {
      const { entities, relationships, viewport, expectedVersion } = JSON.parse(String(init.body));
      const { version } = server.files[uid];
      if (expectedVersion !== version) return Response.json({ currentVersion: version }, { status: 409 });
      server.saves.push({ uid, entities, relationships, viewport });
      Object.assign(server.files[uid], { entities, version: server.files[uid].version + 1 });
    }
    return Response.json(server.files[uid]);
  },
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => server.auth }));
vi.mock('@/components/pages/NotesPage', () => ({ NotesPage: () => null }));
vi.mock('@/components/pages/DashboardPage', () => ({ DashboardPage: () => null }));
vi.mock('@/components/pages/FlowchartPage', () => ({ FlowchartPage: () => null }));
const told = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: Object.assign(() => {}, { success() {}, error: told, info() {}, warning() {}, message() {}, dismiss() {} }) }));

import { ReactFlowProvider, useStoreApi } from '@xyflow/react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { ERDTablePopover } from '@/components/diagram/ERDTablePopover';
import { useERDCanvas } from '@/contexts/ERDCanvasContext';
import { useEditingEntity } from '@/hooks/useEditingEntity';
import { loadDbmlCore } from '@/lib/dbml-core';
import type { Entity } from '@/types';
import { useWorkspace, WorkspaceProvider } from './WorkspaceProvider';

const table = (id: string, ...columns: string[]): Entity => ({
  id, name: id, x: 0, y: 0, color: '#000', constraints: [], indexes: [],
  columns: columns.map((name, i) => ({ id: name, name, type: 'VARCHAR', is_pk: false, is_nullable: true, sort_order: i })),
});
/** `users(email! phone)`: the tables of a file, with a `!` after every Required column. */
const describeTables = (tables: Entity[]) => tables
  .map(({ name, columns }) => `${name}(${columns.map(column => column.name + (column.is_nullable ? '' : '!')).join(' ')})`).join(' ');

const page = {} as {
  workspace: ReturnType<typeof useWorkspace>; tables: Entity[]; editor: ReturnType<typeof useEditingEntity>;
  navigate: (path: string) => void; editTable: (id: string | null) => void; path: string;
};
/** The table editor without its elements: what its panel gets, and the hook that the panel gives it to. */
function TableEditor({ entity }: { entity: Entity }) {
  const nothing = () => {};
  const panel = ERDTablePopover({ entity, floating: null, onTogglePin: nothing, onClose: nothing, onBackToExplorer: nothing }).props.children.props;
  page.editor = useEditingEntity(panel.selectedEntity, panel.onUpdateEntity, panel.waitingEditRef);
  return null;
}
/** What React Flow does with the tables: it forgets them when it closes, which is before the table editor closes. */
function Canvas() {
  const { nodes } = useERDCanvas(), flow = useStoreApi();
  useEffect(() => flow.getState().setNodes(nodes), [flow, nodes]);
  useEffect(() => () => flow.getState().reset(), [flow]);
  return null;
}
/** Like the ERD page: it shows the canvas and the open table editor, and it is gone on another page. */
function Page() {
  const [editing, setEditing] = useState<string | null>(null);
  const tables = useERDCanvas().nodes.map(node => node.data);
  const path = useLocation().pathname;
  Object.assign(page, { workspace: useWorkspace(), tables, path, navigate: useNavigate(), editTable: setEditing });
  const isErdPage = path.startsWith('/diagrams/');
  const entity = isErdPage ? tables.find(({ id }) => id === editing) : undefined;
  return isErdPage ? h(Fragment, null, h(Canvas), entity && h(TableEditor, { key: entity.id, entity })) : null;
}

/** Lets time pass. React renders every 10 ms, as it would between two events. */
async function wait(ms: number) {
  for (let passed = 0; passed < ms; passed += 10) await act(() => vi.advanceTimersByTimeAsync(10));
}
const step = async (run: () => unknown) => { await act(async () => { await run(); }); };

let root: Root;
/** Opens the ERD `shop`, with the editor of its table `users`. A second ERD, `blog`, and a Note exist too. */
async function openShop({ isGuest = false } = {}, relationships: object[] = []) {
  const file = (uid: string, ...entities: Entity[]) => ({ type: 'erd', id: uid, uid, name: uid, version: 1, source_type: 'blank', can_edit: true, entities, relationships: uid === 'shop' ? relationships : [] });
  const files = () => ({ shop: file('shop', table('users', 'email', 'phone'), table('orders', 'total')), blog: file('blog', table('posts', 'title')) });
  Object.assign(server, {
    files: { ...files(), plan: { id: 'plan', uid: 'plan', title: 'Plan', content: '', version: 1 } }, saves: [], delay: 100,
    auth: { isAuthenticated: true, isGuest, user: { id: 'u1', email: 'user@example.com' } },
  });
  Object.assign(disk, { drafts: new Map(), files: isGuest ? files() : {}, isFull: false, delay: 1 });
  const noElement = { nodeType: 1, tagName: 'DIV', addEventListener() {}, removeEventListener() {}, ownerDocument: document };
  root = createRoot(noElement as unknown as HTMLElement);
  await step(() => root.render(h(MemoryRouter, { initialEntries: ['/diagrams/shop'], children: h(ReactFlowProvider, null,
    h(WorkspaceProvider, { isPublicView: false, publicData: null, handleLogout: async () => {}, children: h(Page) })) })));
  await wait(1000);
  await step(() => page.editTable('users'));
  server.saves = [];
}
/** Clicks Required in the row of this column. */
const clickRequired = (id: string) => step(() => {
  const { editingEntity, syncWithParent } = page.editor;
  syncWithParent({ ...editingEntity!, columns: editingEntity!.columns.map(column => column.id === id ? { ...column, is_nullable: !column.is_nullable } : column) }, true);
});
/** Types a new name in the row of this column and leaves the field. The auto-save writes it 800 ms later. */
const rename = async (id: string, name: string) => {
  const { editingEntity, setEditingEntity } = page.editor;
  await step(() => setEditingEntity({ ...editingEntity!, columns: editingEntity!.columns.map(column => column.id === id ? { ...column, name } : column) }));
  await step(() => page.editor.syncWithParent(page.editor.editingEntity!));
};
const open = (uid: string) => step(() => { void page.workspace.handleDiagramSelect(uid).catch(() => {}); });
/** What the file holds after a reload. */
const saved = (uid: string) => describeTables((server.auth.isGuest ? disk : server).files[uid].entities);
const isWarned = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
const uploads = (uid: string) => server.saves.filter(save => save.uid === uid).map(({ entities }) => describeTables(entities));

beforeAll(async () => { await loadDbmlCore(); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  const storage = () => {
    const items = new Map<string, string>();
    return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => items.set(key, value), removeItem: (key: string) => items.delete(key) };
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('localStorage', storage());
  vi.stubGlobal('sessionStorage', storage());
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('BroadcastChannel', class extends EventTarget { postMessage() {} close() {} });
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run, 16));
  const element = { classList: { add() {}, remove() {} } };
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible', querySelector: () => null, documentElement: element, body: element }));
  vi.stubGlobal('window', Object.assign(new EventTarget(), {
    location: { pathname: '/', search: '', href: 'https://app.test/' }, HTMLIFrameElement: class {},
    matchMedia: () => Object.assign(new EventTarget(), { matches: false }),
  }));
});
afterEach(async () => {
  await step(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  told.mockClear();
});

describe('BUG-183 an edit that waits in the table editor', () => {
  it.each([['signed in', false], ['as a guest', true]])('is saved in its own file when another ERD opens at once, %s', async (_, isGuest) => {
    await openShop({ isGuest });
    server.delay = 400;
    await clickRequired('email');
    await open('blog');
    await wait(3000);
    expect(describeTables(page.tables)).toBe('posts(title)');
    expect(saved('shop')).toBe('users(email! phone) orders(total)');
    expect(saved('blog')).toBe('posts(title)');
  });

  it('is saved in its own file when it is made while that file closes', async () => {
    await openShop();
    await rename('email', 'mail');
    await open('blog');
    await wait(50);
    await clickRequired('phone');
    while (page.workspace.activeDiagramId === 'shop') await wait(10);
    expect(saved('shop')).toBe('users(mail phone!) orders(total)');
    await wait(3000);
    expect(describeTables(page.tables)).toBe('posts(title)');
    expect(uploads('blog')).toEqual([]);
  });

  it('does not reach a table with the same id in the other file', async () => {
    await openShop();
    server.files.blog.entities = [{ ...table('users', 'title'), name: 'posts' }];
    await clickRequired('email');
    await open('blog');
    await wait(3000);
    expect(describeTables(page.tables)).toBe('posts(title)');
    expect(saved('shop')).toBe('users(email! phone) orders(total)');
    expect(saved('blog')).toBe('posts(title)');
  });

  it('is refused when a teammate saved its file in the meantime, also while another ERD opens', async () => {
    await openShop();
    Object.assign(server.files.shop, { version: 2, entities: [table('users', 'email', 'added_by_teammate')] });
    server.files.blog.version = 2;
    await clickRequired('email');
    await open('blog');
    await wait(3000);
    expect(uploads('shop')).toEqual([]);
    expect(saved('shop')).toBe('users(email added_by_teammate)');
    expect(saved('blog')).toBe('posts(title)');
  });

  it.each(['/diagrams/blog', '/notes/plan', '/trash'])('is saved when a link opens %s directly', async path => {
    await openShop();
    await clickRequired('email');
    await step(() => page.navigate(path));
    await wait(3000);
    expect(saved('shop')).toBe('users(email! phone) orders(total)');
    expect(saved('blog')).toBe('posts(title)');
  });

  it('is saved when the file list opens, and the file that opens next is left alone', async () => {
    await openShop();
    const viewport = { x: 5, y: 5, zoom: 1 };
    page.workspace.viewportRef.current = viewport;
    await clickRequired('email');
    await step(() => { void page.workspace.handleViewChange('erd', true); });
    await wait(1000);
    expect(saved('shop')).toBe('users(email! phone) orders(total)');
    expect(server.saves).toMatchObject([{ uid: 'shop', viewport }]);
    await open('blog');
    await wait(3000);
    expect(describeTables(page.tables)).toBe('posts(title)');
    expect(uploads('blog')).toEqual([]);
  });

  it('is saved when the Team is no longer available', async () => {
    await openShop();
    await clickRequired('email');
    await step(() => {
      void page.workspace.flushPendingSaves();
      void page.workspace.refreshTeamScope();
    });
    await wait(3000);
    expect(saved('shop')).toBe('users(email! phone) orders(total)');
  });

  it('keeps its file open when it cannot be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openShop();
    disk.isFull = true;
    await clickRequired('email');
    // The save fails before the page had the time to render the edit.
    await step(() => { void page.workspace.handleDiagramSelect('blog').catch(() => {}); return vi.advanceTimersByTimeAsync(100); });
    expect(page.workspace.activeDiagramId).toBe('shop');
    expect(describeTables(page.tables)).toBe('users(email! phone) orders(total)');
    disk.isFull = false;
    await open('blog');
    await wait(3000);
    expect(page.workspace.activeDiagramId).toBe('blog');
    expect(saved('shop')).toBe('users(email! phone) orders(total)');
  });

  it('keeps its file open when another ERD opens during its save, and that save fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openShop();
    await clickRequired('email');
    disk.isFull = true;
    // The 300 ms are over, but the page did not render the edit yet.
    await step(async () => { await vi.advanceTimersByTimeAsync(300); void page.workspace.handleDiagramSelect('blog').catch(() => {}); });
    await wait(500);
    expect(page.workspace.activeDiagramId).toBe('shop');
    expect(describeTables(page.tables)).toBe('users(email! phone) orders(total)');
  });

  it('is saved at once when the tab is hidden', async () => {
    await openShop();
    await clickRequired('email');
    await step(() => {
      Object.assign(document, { visibilityState: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await wait(150);
    expect(saved('shop')).toBe('users(email! phone) orders(total)');
  });

  it('makes the page warn before it closes, until the edit is saved', async () => {
    await openShop();
    expect(isWarned()).toBe(false);
    await clickRequired('email');
    expect(isWarned()).toBe(true);
    await wait(3000);
    expect(isWarned()).toBe(false);
  });

  it.each(['/notes/plan', '/trash'])('makes the page warn until it is stored in the browser, also after a link opened %s', async path => {
    await openShop();
    disk.delay = 500;
    await clickRequired('email');
    await step(() => page.navigate(path));
    await wait(400);
    expect(disk.drafts.size).toBe(0);
    expect(isWarned()).toBe(true);
    await wait(200);
    expect(disk.drafts.size).toBe(1);
    expect(isWarned()).toBe(false);
  });

  it('goes to the canvas when its editor closes, so that Undo takes it back', async () => {
    await openShop();
    await clickRequired('email');
    await step(() => page.editTable(null));
    expect(describeTables(page.tables)).toBe('users(email! phone) orders(total)');
    await step(() => page.workspace.undo());
    await wait(3000);
    expect(saved('shop')).toBe('users(email phone) orders(total)');
  });

  it('is dropped with its table, which only Undo brings back', async () => {
    await openShop();
    await clickRequired('email');
    await step(() => page.workspace.deleteEntity('users'));
    await wait(3000);
    expect(describeTables(page.tables)).toBe('orders(total)');
    expect(new Set(uploads('shop'))).toEqual(new Set(['orders(total)']));
    await step(() => page.workspace.undo());
    expect(describeTables(page.tables)).toBe('users(email phone) orders(total)');
    expect(page.workspace.canUndo).toBe(false);
  });

  it('still waits 300 ms, so that quick edits are one Undo step', async () => {
    await openShop();
    await clickRequired('email');
    await wait(200);
    await clickRequired('phone');
    await wait(280);
    expect(describeTables(page.tables)).toBe('users(email phone) orders(total)');
    await wait(50);
    expect(describeTables(page.tables)).toBe('users(email! phone!) orders(total)');
    await step(() => page.workspace.undo());
    expect(describeTables(page.tables)).toBe('users(email phone) orders(total)');
  });
});

describe('BUG-176 a table name that is taken while an edit with it waits', () => {
  const relation = { id: 'r1', source_entity_id: 'users', source_column_id: 'phone', target_entity_id: 'orders', target_column_id: 'total' };
  /** `users` becomes `people` with a Required `email`. Before that is sent, `orders` gets the same name. */
  async function waitWithTakenName(isGuest: boolean) {
    await openShop({ isGuest }, [relation]);
    const [users, orders] = page.tables;
    const columns = users.columns.map(column => column.id === 'email' ? { ...column, is_nullable: false } : column);
    await step(() => page.editor.syncWithParent({ ...users, name: 'people', columns }, true));
    await step(() => page.workspace.handleEntityUpdate({ ...orders, name: 'People' }));
  }
  const leave: Record<string, () => unknown> = {
    '/diagrams/blog': () => page.workspace.handleDiagramSelect('blog'),
    '/notes/plan': () => page.workspace.handleNoteSelect('plan'),
    '/': () => page.workspace.handleViewChange('dashboard' as never),
  };
  const cases = Object.keys(leave).flatMap(path => ['a click', 'a link'].flatMap(by => [[path, by, 'signed in'], [path, by, 'as a guest']]));
  it.each(cases)('keeps the old name and saves the other edits when %s opens with %s, %s', async (path, by, who) => {
    await waitWithTakenName(who === 'as a guest');
    await step(() => { void (by === 'a link' ? page.navigate(path) : leave[path]()); });
    await wait(3000);
    expect(page.path).toBe(path);
    expect(saved('shop')).toBe('users(email! phone) People(total)');
    expect(saved('blog')).toBe('posts(title)');
    for (const { entities, relationships } of server.saves.filter(({ uid }) => uid === 'shop'))
      expect([new Set(entities.map(({ name }) => name.toLowerCase())).size, relationships.length]).toEqual([2, 1]);
    expect(told.mock.calls).toEqual([['Duplicate Table Name', { description: 'A table with the name "people" already exists.' }]]);
  });
});

it('BUG-183 never saves a file that is still loading as an empty canvas', async () => {
  await openShop();
  await open('blog');
  await wait(50);
  expect(page.workspace.isERDItemLoading).toBe(true);
  await step(() => { void page.workspace.saveDiagram([], [], { x: 0, y: 0, zoom: 1 }); });
  await wait(3000);
  expect(describeTables(page.tables)).toBe('posts(title)');
  expect(saved('blog')).toBe('posts(title)');
});
