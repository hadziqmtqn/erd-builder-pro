import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A reload leaves the in-memory lists empty while the files are still in IndexedDB; every hook here starts that way.
const hooks = vi.hoisted(() => ({ slots: [] as any[], cursor: 0 }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useCallback: (fn: unknown) => fn,
  useEffect: () => {},
  useRef: (value: unknown) => ({ current: value }),
  useState: (initial: unknown) => {
    const slot = hooks.cursor++;
    if (!(slot in hooks.slots)) hooks.slots[slot] = initial;
    return [hooks.slots[slot], (next: any) => { hooks.slots[slot] = typeof next === 'function' ? next(hooks.slots[slot]) : next; }];
  },
}));
const store = vi.hoisted(() => ({ files: new Map<string, any>(), draft: null as any, cleared: [] as string[] }));
vi.mock('../lib/localPersistence', () => ({
  localPersistence: {
    getResource: async (id: string) => structuredClone(store.files.get(id)) ?? null,
    getAllResources: async (type: string) => structuredClone([...store.files.values()].filter(file => file.type === type)),
    saveResource: async (file: any) => { store.files.set(file.id, structuredClone(file)); },
    deleteResource: async (id: string) => { store.files.delete(id); },
    getDraft: async () => store.draft,
    clearDraft: async (type: string, id: string) => { store.cleared.push(`${type}/${id}`); },
  },
}));
vi.mock('../lib/api', () => ({ apiFetch: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { apiFetch } from '../lib/api';
import { useDiagrams } from './useDiagrams';
import { useFlowcharts } from './useFlowcharts';
import { useNotes } from './useNotes';
import { useProjects } from './useProjects';

const render = {
  notes: () => { hooks.cursor = 0; return useNotes(true); },
  flowchart: (isGuest = true) => { hooks.cursor = 0; return useFlowcharts(isGuest); },
  erd: () => { hooks.cursor = 0; return useDiagrams(true, 'erd', true); },
};

beforeEach(() => {
  vi.clearAllMocks();
  hooks.slots = [];
  store.draft = null;
  store.cleared = [];
  vi.stubGlobal('sessionStorage', { getItem: () => null });
  store.files = new Map([
    { type: 'notes', id: 'n-uid', uid: 'n-uid', title: 'Plan', content: '<p>Kept</p>' },
    { type: 'flowchart', id: 'f1', uid: 'f-uid', title: 'Checkout', data: '{"nodes":[1]}' },
    { type: 'erd', id: 'e1', uid: 'e-uid', name: 'Shop' },
  ].map(file => [file.id, file]));
});
afterEach(() => {
  expect(apiFetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe('Guest files after a reload (ERD-012.1)', () => {
  it('opens a note with its content', async () => {
    await render.notes().selectNote('n-uid');
    expect(render.notes().notes).toEqual([expect.objectContaining({ uid: 'n-uid', title: 'Plan', content: '<p>Kept</p>' })]);
  });

  it('opens a flowchart with its content', async () => {
    await render.flowchart().selectFlowchart('f-uid');
    expect(render.flowchart().flowcharts).toEqual([expect.objectContaining({ uid: 'f-uid', data: '{"nodes":[1]}' })]);
    expect(render.flowchart().activeFlowchartId).toBe('f-uid');
  });

  it('keeps the new title and Project of a flowchart that has an older draft', async () => {
    store.draft = { sync_pending: false, data: JSON.stringify({ title: 'Old title', project_id: 'old', data: '{"nodes":[0]}' }) };
    await render.flowchart().updateFlowchart('f-uid', 'Renamed');
    await render.flowchart().moveFlowchartToProject('f-uid', 'p1');
    await render.flowchart().selectFlowchart('f-uid');
    expect(render.flowchart().flowcharts).toEqual([expect.objectContaining({ title: 'Renamed', project_id: 'p1', data: '{"nodes":[1]}' })]);
  });

  it('does not open a file that is in the Trash', async () => {
    for (const file of store.files.values()) file.is_deleted = true;
    await render.notes().selectNote('n-uid');
    expect(render.notes().notes).toEqual([]);
    hooks.slots = [];
    await render.flowchart().selectFlowchart('f-uid');
    expect(render.flowchart().flowcharts).toEqual([]);
  });

  it.each([
    ['note', 'n-uid', 'notes/n-uid', () => render.notes().updateNote('n-uid', 'Renamed'), () => render.notes().moveNoteToProject('n-uid', 'p1'), () => render.notes().deleteNote('n-uid'), () => render.notes().deleteNotePermanent('n-uid')],
    ['flowchart', 'f1', 'flowchart/f-uid', () => render.flowchart().updateFlowchart('f-uid', 'Renamed'), () => render.flowchart().moveFlowchartToProject('f-uid', 'p1'), () => render.flowchart().deleteFlowchart('f-uid'), () => render.flowchart().deleteFlowchartPermanent('f-uid')],
    ['diagram', 'e1', 'erd/e-uid', () => render.erd().updateDiagram('e-uid', 'Renamed'), () => render.erd().moveDiagramToProject('e-uid', 'p1'), () => render.erd().deleteDiagram('e-uid'), () => render.erd().deleteDiagramPermanent('e-uid')],
  ])('renames, moves, trashes and deletes a %s by its uid', async (_type, id, draft, rename, move, trash, remove) => {
    await rename();
    expect(store.files.get(id).title ?? store.files.get(id).name).toBe('Renamed');
    await move();
    expect(store.files.get(id).project_id).toBe('p1');
    await trash();
    expect(store.files.get(id)).toMatchObject({ is_deleted: true, deleted_at: expect.any(String) });
    await remove();
    expect(store.files.has(id)).toBe(false);
    expect(store.cleared).toEqual([draft]);
  });

  it('deletes the files of a permanently deleted Project with their drafts, and no others', async () => {
    store.files.set('p1', { type: 'project', id: 'p1', name: 'Shop', is_deleted: true });
    for (const id of ['n-uid', 'f1', 'e1']) Object.assign(store.files.get(id), { project_id: 'p1', is_deleted: true });
    store.files.set('d1', { type: 'drawings', id: 'd1', title: 'Sketch', project_id: 'p1', is_deleted: true });
    store.files.set('n2', { type: 'notes', id: 'n2', uid: 'n2', title: 'Elsewhere', project_id: 'p2' });
    hooks.cursor = 0;
    await useProjects(true).deleteProjectPermanent('p1');
    expect([...store.files.keys()]).toEqual(['n2']);
    expect(store.cleared.sort()).toEqual(['drawings/d1', 'erd/e-uid', 'flowchart/f-uid', 'notes/n-uid']);
  });

  it('duplicates a note that is not in the list', async () => {
    await render.notes().duplicateNote('n-uid', 'Copy of Plan');
    expect([...store.files.values()].filter(file => file.type === 'notes')).toEqual([
      expect.objectContaining({ title: 'Plan' }),
      expect.objectContaining({ title: 'Copy of Plan', content: '<p>Kept</p>' }),
    ]);
  });
});

describe('Moving a flowchart to the Trash', () => {
  const two = [{ id: 'f1', uid: 'f-uid', title: 'Checkout' }, { id: 'f2', uid: 'f2-uid', title: 'Refund' }] as any[];

  it.each([
    ['deleteFlowchart', true], ['deleteFlowchartPermanent', true],
    ['deleteFlowchart', false], ['deleteFlowchartPermanent', false],
  ] as const)('%s keeps the other flowcharts in the list (guest: %s)', async (action, isGuest) => {
    vi.mocked(apiFetch).mockResolvedValue({ ok: true } as Response);
    render.flowchart(isGuest).setFlowcharts(two);

    await render.flowchart(isGuest)[action]('f-uid');

    expect(render.flowchart(isGuest).flowcharts.map(file => file.uid)).toEqual(['f2-uid']);
    if (!isGuest) vi.mocked(apiFetch).mockClear();
  });

  it('closes the flowchart when it was open', async () => {
    render.flowchart().setFlowcharts(two);
    render.flowchart().setActiveFlowchartId('f-uid');
    await render.flowchart().deleteFlowchart('f-uid');
    expect(render.flowchart().activeFlowchartId).toBeNull();
  });
});
