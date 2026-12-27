import { beforeEach, describe, expect, it, vi } from 'vitest';

// Same hook harness as useERDSession.viewport.test.ts, with a canvas that keeps its tables.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0 }));
const flow = vi.hoisted(() => ({ nodes: [] as any[], setViewport: vi.fn(), clearHistory: vi.fn() }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useRef: (current: unknown) => hooks.slots[hooks.cursor++] ??= { current },
  useCallback: (callback: unknown) => callback,
  useEffect: () => {},
  useState: (initial: any) => [typeof initial === 'function' ? initial() : initial, vi.fn()],
}));
vi.mock('@xyflow/react', async original => ({
  ...await original<typeof import('@xyflow/react')>(),
  useNodesState: () => [flow.nodes, (next: any) => { flow.nodes = typeof next === 'function' ? next(flow.nodes) : next; }, vi.fn()],
  useEdgesState: () => [[], vi.fn(), vi.fn()],
  useReactFlow: () => ({ setViewport: flow.setViewport, getNodes: () => [], getEdges: () => [] }),
}));
vi.mock('./useUndoRedo', () => ({ useUndoRedo: () => ({ clearHistory: flow.clearHistory, takeSnapshot: vi.fn() }) }));
vi.mock('@/contexts/FileSessionContext', () => ({ useEditorActive: () => () => true }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn() } }));

import { fakeIndexedDB } from '../lib/__tests__/fake-indexed-db';
import { localPersistence } from '../lib/localPersistence';
import { ShownDocuments } from '../lib/shown-documents';
import { DraftType } from '../types';
import { useERDSession } from './useERDSession';

const browser = fakeIndexedDB();
const server = { versions: {} as Record<string, number>, delays: {} as Record<string, Promise<void>> };
/** The table is named after the version it came from. */
const diagram = (uid: string) => ({
  id: uid, uid, name: uid, version: server.versions[uid], relationships: [], viewport_x: 5, viewport_y: 5, viewport_zoom: 1,
  entities: [{ id: 't1', name: `${uid} v${server.versions[uid]}`, x: 0, y: 0, columns: [] }],
});
const tables = () => flow.nodes.map(node => node.data.name);
let shown: ShownDocuments;

const session = () => { hooks.cursor = 0; return useERDSession(false, false, true, () => {}, undefined, true, shown); };
const load = (uid: string, options?: Parameters<ReturnType<typeof session>['handleDiagramSelect']>[2]) => session().handleDiagramSelect(uid, vi.fn(), options);
const version = (uid: string) => shown.version(DraftType.ERD, uid);

beforeEach(() => {
  hooks.slots = [];
  flow.nodes = [];
  vi.clearAllMocks();
  browser.clear();
  shown = new ShownDocuments();
  server.versions = { shop: 1, blog: 1 };
  server.delays = {};
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) });
  vi.stubGlobal('sessionStorage', { getItem: () => null });
  vi.stubGlobal('indexedDB', browser);
  vi.stubGlobal('fetch', async (url: string) => {
    const uid = url.split('/').pop()!;
    const answer = diagram(uid);
    await server.delays[uid];
    return Response.json(answer);
  });
});

describe('loading an ERD that is already open (BUG-185)', () => {
  it('shows a teammate\'s newer version in place, where the viewer is looking, and remembers its version', async () => {
    await load('shop');
    server.versions.shop = 2;
    flow.setViewport.mockClear();
    flow.clearHistory.mockClear();
    await load('shop', { silent: true, force: true });
    expect(tables()).toEqual(['shop v2']);
    expect(await version('shop')).toBe(2);
    expect(flow.setViewport).not.toHaveBeenCalled();
    expect(flow.clearHistory).toHaveBeenCalledOnce();
  });

  it('keeps the canvas, its version and Undo when a load only reads the file', async () => {
    await load('shop');
    server.versions.shop = 2;
    flow.clearHistory.mockClear();
    await load('shop', { silent: true });
    expect(tables()).toEqual(['shop v1']);
    expect(await version('shop')).toBe(1);
    expect(flow.clearHistory).not.toHaveBeenCalled();
  });

  it('drops an answer that is no longer wanted', async () => {
    await load('shop');
    server.versions.shop = 2;
    await load('shop', { silent: true, force: true, isStale: () => true });
    expect(tables()).toEqual(['shop v1']);
    expect(await version('shop')).toBe(1);
  });

  it('never lets a late answer for one file replace the file opened after it', async () => {
    let answer = () => {};
    server.delays.shop = new Promise(resolve => { answer = resolve; });
    const slow = load('shop', { silent: true, force: true });
    await load('blog', { silent: true, force: true });
    answer();
    await slow;
    expect(tables()).toEqual(['blog v1']);
    expect(await version('shop')).toBeNull();
    expect(await version('blog')).toBe(1);
  });

  it('keeps an unsent draft on screen with the version it was made from', async () => {
    await load('shop');
    const draft = { nodes: [{ id: 't1', type: 'entity', position: { x: 0, y: 0 }, data: { id: 't1', name: 'my draft', columns: [] } }], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
    await shown.save(DraftType.ERD, 'shop', JSON.stringify(draft), true);
    server.versions.shop = 2;
    await load('shop', { silent: true, force: true });
    expect(tables()).toEqual(['my draft']);
    expect(await version('shop')).toBe(1);
    expect((await localPersistence.getAllPendingSyncs())[0].base_version).toBe(1);
  });
});
