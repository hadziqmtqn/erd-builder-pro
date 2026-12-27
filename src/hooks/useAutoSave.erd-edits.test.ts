import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real useDiagrams and useAutoSave without a DOM runtime: state and refs live in slots, and an effect runs
// again, after its clean-up, when one of its dependencies changes. As in React, layout effects go before the others.
const hooks = vi.hoisted(() => ({ slots: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => {
  const isSame = (before: unknown[] | undefined, now: unknown[]) => !!before && now.every((dep, i) => Object.is(dep, before[i]));
  return {
    ...await original<typeof import('react')>(),
    useState: (initial: unknown) => {
      const slot = hooks.slots[hooks.cursor++] ??= { value: initial };
      return [slot.value, slot.set ??= (next: any) => { slot.value = typeof next === 'function' ? next(slot.value) : next; }];
    },
    useRef: (current: unknown) => hooks.slots[hooks.cursor++] ??= { current },
    useCallback: (callback: unknown, deps: unknown[]) => {
      const slot = hooks.slots[hooks.cursor++] ??= {};
      if (!isSame(slot.deps, deps)) Object.assign(slot, { callback, deps });
      return slot.callback;
    },
    useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
      const slot = hooks.slots[hooks.cursor++] ??= {};
      if (isSame(slot.deps, deps)) return;
      slot.deps = deps;
      hooks.effects.push(() => { slot.cleanUp?.(); slot.cleanUp = effect(); });
    },
    useLayoutEffect: (effect: () => void | (() => void), deps: unknown[]) => {
      const slot = hooks.slots[hooks.cursor++] ??= {};
      if (isSame(slot.deps, deps)) return;
      slot.deps = deps;
      hooks.effects.unshift(() => { slot.cleanUp?.(); slot.cleanUp = effect(); });
    },
  };
});
const disk = vi.hoisted(() => ({ files: {} as Record<string, any>, drafts: {} as Record<string, any>, saves: [] as string[], saveTime: 0, isFull: false }));
vi.mock('../lib/localPersistence', () => ({
  getDraftOwner: () => '',
  localPersistence: {
    getResource: async (id: string) => structuredClone(disk.files[id]),
    saveResource: async (file: any) => {
      if (disk.isFull) throw new Error('No space left');
      if (disk.saveTime) await new Promise(resolve => setTimeout(resolve, disk.saveTime));
      disk.files[file.id] = structuredClone(file);
    },
    saveDraft: async (_type: string, id: string, data: string) => { disk.saves.push(id); disk.drafts[id] = JSON.parse(data); },
  },
}));
vi.mock('../lib/diagramVersioning', () => ({ getCachedDiagramVersion: async () => null }));
vi.mock('../lib/api', () => ({ apiFetch: vi.fn(async () => Response.json({ success: true })) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import type { Edge, Node } from '@xyflow/react';
import type { Entity } from '../types';
import { loadDbmlCore } from '../lib/dbml-core';
import { createOpenFileEdits } from '../lib/open-file-edits';
import { useAutoSave, type UseAutoSaveParams } from './useAutoSave';
import { useDiagrams } from './useDiagrams';

const wait = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms); });
const table = (id: string, name: string) => ({
  id, type: 'entity', position: { x: 0, y: 0 }, data: { id, name, color: '#000', columns: [], constraints: [], indexes: [] },
}) as unknown as Node<Entity>;
const relation = { id: 'r1', source: 'users', target: 'users' } as Edge;
const erdFile = (id: string, table: string) => ({ type: 'erd', id, uid: id, name: id, entities: [{ id: table, name: table }], relationships: [] });

/** A guest, or a signed-in user, with the file `shop` open and a second file, `blog`. */
function openErd({ isGuest = true } = {}) {
  hooks.slots = [];
  Object.assign(disk, { files: { shop: erdFile('shop', 'users'), blog: erdFile('blog', 'posts') }, drafts: {}, saves: [], saveTime: 0, isFull: false });
  const page = {
    nodes: [table('users', 'users')], edges: [relation], saveCounter: 0, isERDItemLoading: false,
    isLocalSavingRef: { current: false }, lastLoadedDiagramIdRef: { current: 'shop' }, lastSaveCallRef: { current: 0 },
    // The hook once ignored edits while this was set, for a second after another tab's update.
    isIncomingSyncRef: { current: false },
    triggerDebouncedSync: vi.fn(), broadcastMessage: vi.fn(), syncDrafts: vi.fn(async () => {}),
  };
  const setIsLocalSaving = (isSaving: boolean) => { page.isLocalSavingRef.current = isSaving; };
  const viewportRef = { current: { x: 0, y: 0, zoom: 1 } };
  const render = () => {
    hooks.cursor = 0;
    const files = useDiagrams(true, 'erd', isGuest);
    const hook = { ...files, ...useAutoSave({
      ...files, ...page, setIsLocalSaving, viewportRef, view: 'erd', isAuthenticated: true, isGuest, isPublicView: false, isRefreshing: false,
      flowchartsSaveTimeoutRef: { current: null }, flowchartEdits: createOpenFileEdits(),
    } as unknown as UseAutoSaveParams) };
    hooks.effects.splice(0).forEach(run => run());
    return hook;
  };
  render().setActiveDiagramId('shop');
  render();
  return {
    page, render,
    /** The user renames the table: useERDSession gives it new data and raises the edit counter. */
    edit(name: string) {
      page.nodes = page.nodes.map(node => ({ ...node, data: { ...node.data, name } }));
      page.saveCounter++;
      render();
    },
    /** What a button of the table editor does right after its edit. */
    async saveAtOnce(edges = page.edges) {
      await render().saveDiagram(page.nodes, edges, viewportRef.current);
      page.lastSaveCallRef.current = Date.now();
    },
    setTabVisible(isVisible: boolean) {
      Object.assign(document, { visibilityState: isVisible ? 'visible' : 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    },
    async openBlog(loadTime: number) {
      await render().flushPendingSaves();
      render().setActiveDiagramId('blog');
      Object.assign(page, { nodes: [], edges: [], isERDItemLoading: true });
      render();
      await wait(loadTime);
      Object.assign(page, { nodes: [table('posts', 'posts')], isERDItemLoading: false });
      page.lastLoadedDiagramIdRef.current = 'blog';
      render();
    },
    savedName: () => disk.files.shop.entities[0].name,
  };
}

beforeAll(async () => { await loadDbmlCore(); });
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  vi.stubGlobal('sessionStorage', { getItem: () => null });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('BUG-181 every ERD edit is saved', () => {
  it('saves an edit made right after the previous save', async () => {
    const erd = openErd();
    erd.edit('members');
    await vi.advanceTimersByTimeAsync(850);
    expect(erd.savedName()).toBe('members');
    erd.edit('customers');
    await vi.advanceTimersByTimeAsync(2000);
    expect(erd.savedName()).toBe('customers');
  });

  it('saves an edit made while a slow save is running', async () => {
    const erd = openErd();
    disk.saveTime = 600;
    erd.edit('members');
    await vi.advanceTimersByTimeAsync(900);
    erd.edit('customers');
    await vi.advanceTimersByTimeAsync(3000);
    expect(erd.savedName()).toBe('customers');
  });

  it('saves an Undo to the earlier saved canvas while the next save is still running', async () => {
    const erd = openErd();
    erd.edit('members');
    await vi.advanceTimersByTimeAsync(1500);
    const members = erd.page.nodes;
    disk.saveTime = 600;
    erd.edit('customers');
    await vi.advanceTimersByTimeAsync(900);
    erd.page.nodes = members;
    erd.page.saveCounter++;
    erd.render();
    await vi.advanceTimersByTimeAsync(3000);
    expect(erd.savedName()).toBe('members');
  });

  it("saves an edit made right after another tab's update", async () => {
    const erd = openErd();
    erd.page.isIncomingSyncRef.current = true;
    erd.edit('members');
    await vi.advanceTimersByTimeAsync(2000);
    expect(erd.savedName()).toBe('members');
  });

  it('keeps the unsaved state while a newer edit waits, so closing the tab warns and hiding it saves', async () => {
    const erd = openErd();
    disk.saveTime = 300;
    erd.edit('members');
    await vi.advanceTimersByTimeAsync(900);
    erd.edit('customers');
    await vi.advanceTimersByTimeAsync(250);
    expect(erd.savedName()).toBe('members');
    expect(erd.page.isLocalSavingRef.current).toBe(true);
    erd.setTabVisible(false);
    await vi.advanceTimersByTimeAsync(350);
    expect(erd.savedName()).toBe('customers');
    await vi.advanceTimersByTimeAsync(2000);
    expect(erd.page.isLocalSavingRef.current).toBe(false);
  });

  it('keeps the unsaved state for an edit made while the save of a hidden tab is running', async () => {
    const erd = openErd();
    disk.saveTime = 300;
    erd.edit('members');
    erd.setTabVisible(false);
    await vi.advanceTimersByTimeAsync(100);
    erd.setTabVisible(true);
    erd.edit('customers');
    await vi.advanceTimersByTimeAsync(300);
    expect(erd.savedName()).toBe('members');
    expect(erd.page.isLocalSavingRef.current).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(erd.savedName()).toBe('customers');
    expect(erd.page.isLocalSavingRef.current).toBe(false);
  });
});

describe('BUG-181 opening another file', () => {
  it.each(['by the auto-save', 'at once by the table editor'])('saves the last edit once and leaves the opened file alone (%s)', async by => {
    const erd = openErd();
    erd.edit('members');
    if (by !== 'by the auto-save') await erd.saveAtOnce();
    const opening = erd.openBlog(300);
    await vi.advanceTimersByTimeAsync(3000);
    await opening;
    expect(erd.savedName()).toBe('members');
    expect(disk.saves).toEqual(['shop']);
    expect(erd.page.broadcastMessage).toHaveBeenCalledExactlyOnceWith('DRAFT_UPDATED', 'erd', 'shop');
  });

  it('tells the other tabs once when the auto-save was already running', async () => {
    const erd = openErd();
    disk.saveTime = 600;
    erd.edit('members');
    await vi.advanceTimersByTimeAsync(900);
    const opening = erd.openBlog(300);
    await vi.advanceTimersByTimeAsync(3000);
    await opening;
    expect(erd.savedName()).toBe('members');
    expect(disk.saves).not.toContain('blog');
    expect(erd.page.broadcastMessage).toHaveBeenCalledExactlyOnceWith('DRAFT_UPDATED', 'erd', 'shop');
  });

  it.each([
    ['saved', { saveTime: 300, uploadTime: 0 }],
    ['uploaded', { saveTime: 0, uploadTime: 300 }],
  ])('also saves an edit made while the previous one is being %s', async (_step, { saveTime, uploadTime }) => {
    const erd = openErd();
    disk.saveTime = saveTime;
    erd.page.syncDrafts.mockImplementation(() => wait(uploadTime));
    erd.edit('members');
    const opening = erd.openBlog(300);
    await vi.advanceTimersByTimeAsync(100);
    erd.edit('customers');
    await vi.advanceTimersByTimeAsync(3000);
    await opening;
    expect(erd.savedName()).toBe('customers');
    expect(disk.saves).toEqual(['shop', 'shop']);
    expect(erd.page.isLocalSavingRef.current).toBe(false);
  });
});

describe('BUG-199 leaving the file before an edit of the table editor is rendered', () => {
  it.each(['before', 'after'])('keeps that edit when the auto-save of an earlier edit was still to run (%s the DBML text saved the older canvas)', async order => {
    const erd = openErd();
    erd.edit('members');
    const older = erd.page.nodes, newer = older.map(node => ({ ...node, data: { ...node.data, name: 'customers' } }));
    const save = (nodes: typeof older) => { void erd.render().saveDiagram(nodes, erd.page.edges, { x: 0, y: 0, zoom: 1 }); };
    erd.render().sentCanvasRef.current = { id: 'shop', nodes: newer, edges: erd.page.edges };
    save(newer);
    if (order === 'after') save(older);
    erd.render().setActiveDiagramId('blog');
    erd.render();
    await vi.advanceTimersByTimeAsync(3000);
    expect(erd.savedName()).toBe('customers');
    expect(disk.files.blog.entities[0].name).toBe('posts');
  });
});

describe('BUG-199 moving the file to the Trash while an edit waits', () => {
  it.each([['as a guest', true], ['signed in', false]])('keeps the edit for a restore, and the file stays in the Trash (%s)', async (_, isGuest) => {
    const erd = openErd({ isGuest });
    erd.edit('members');
    const deleting = erd.render().deleteDiagram('shop');
    await vi.advanceTimersByTimeAsync(100);
    await deleting;
    expect(erd.render().activeDiagramId).toBeNull();
    await vi.advanceTimersByTimeAsync(3000);
    expect(disk.saves).toEqual(['shop']);
    expect(disk.drafts.shop.nodes[0].data.name).toBe('members');
    if (isGuest) expect(disk.files.shop).toMatchObject({ is_deleted: true, entities: [{ name: 'members' }] });
  });
});

describe('BUG-181 one edit is saved once', () => {
  it.each(['stays open', 'is hidden'])('does not save again what the table editor saved at once, but still syncs and tells the other tabs (the tab %s)', async tab => {
    const erd = openErd();
    erd.edit('members');
    await erd.saveAtOnce();
    if (tab === 'is hidden') erd.setTabVisible(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(erd.savedName()).toBe('members');
    expect(disk.saves).toEqual(['shop']);
    expect(erd.page.triggerDebouncedSync).toHaveBeenCalled();
    expect(erd.page.broadcastMessage).toHaveBeenCalledExactlyOnceWith('DRAFT_UPDATED', 'erd', 'shop');
    expect(erd.page.isLocalSavingRef.current).toBe(false);
  });

  it('saves the final canvas when the second of two quick clicks also removed a relationship', async () => {
    const erd = openErd();
    erd.edit('members');
    await erd.saveAtOnce();
    erd.edit('customers');
    erd.page.edges = [];
    await erd.saveAtOnce([relation]);
    expect(disk.files.shop.relationships).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(erd.savedName()).toBe('customers');
    expect(disk.files.shop.relationships).toHaveLength(0);
  });

  it("does not save another tab's update again or send it back", async () => {
    const erd = openErd();
    erd.page.nodes = [table('users', 'members')];
    erd.render();
    await vi.advanceTimersByTimeAsync(3000);
    expect(disk.saves).toEqual([]);
    expect(erd.page.broadcastMessage).not.toHaveBeenCalled();
  });

  it('saves again when the first save failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const erd = openErd();
    disk.isFull = true;
    erd.edit('members');
    await erd.saveAtOnce();
    disk.isFull = false;
    await vi.advanceTimersByTimeAsync(2000);
    expect(erd.savedName()).toBe('members');
  });
});
