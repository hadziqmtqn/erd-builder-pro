import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real Drawing hooks together, wired like WorkspaceProvider does, over a storage that takes time to write.
const react = vi.hoisted(() => ({ slots: [] as any[], cursor: 0 }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useEffect: () => {},
  useLayoutEffect: () => {},
  useRef: (current: unknown) => react.slots[react.cursor++] ??= { current },
  useState: (initial: unknown) => {
    const slot = react.cursor++;
    if (!(slot in react.slots)) react.slots[slot] = initial;
    return [react.slots[slot], (next: any) => { react.slots[slot] = typeof next === 'function' ? next(react.slots[slot]) : next; }];
  },
}));
const storage = vi.hoisted(() => ({
  drafts: new Map<string, any>(), writes: [] as string[][], server: new Map<string, string>(),
  saveTime: 10, loadTime: 100, isFull: false, isOffline: false, last: Promise.resolve() as Promise<unknown>,
}));
const later = vi.hoisted(() => (ms: number) => new Promise(resolve => setTimeout(resolve, ms)));
const strokesOf = vi.hoisted(() => (data: string | undefined) => data ? JSON.parse(data).elements.map((element: any) => element.id) as string[] : []);
vi.mock('../lib/localPersistence', () => ({
  localPersistence: {
    // One write at a time in the order of the calls, like IndexedDB.
    saveDraft: (_type: string, id: string, data: string) => storage.last = storage.last.catch(() => {}).then(async () => {
      await later(storage.saveTime);
      if (storage.isFull) throw new Error('The disk is full');
      storage.drafts.set(id, { data, sync_pending: true });
      storage.writes.push(strokesOf(JSON.parse(data).data));
    }),
    getDraft: async (_type: string, id: string) => storage.drafts.get(id) ?? null,
  },
}));
vi.mock('../lib/api', () => ({
  apiFetch: vi.fn(async (path: string) => {
    await later(storage.loadTime);
    if (storage.isOffline) throw new Error('Offline');
    const uid = path.split('/').pop()!;
    return { ok: true, json: async () => ({ id: uid === 'a' ? 1 : 2, uid, title: uid, data: storage.server.get(uid) }) };
  }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { createOpenFileEdits } from '../lib/open-file-edits';
import { useAutoSave } from './useAutoSave';
import { useDrawingChangeHandler } from './useDrawingChangeHandler';
import { useDrawings } from './useDrawings';

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const scene = (strokes: string[], signature = 'old') => JSON.stringify({
  elements: strokes.map(id => ({ id, type: 'freedraw', version: 1 })),
  appState: { viewBackgroundColor: '#ffffff' },
  files: { photo: { id: 'photo', dataURL: `https://storage.test/photo.png?X-Amz-Signature=${signature}` } },
});
/** The strokes in the saved file, or undefined when nothing was saved. */
const saved = (uid = 'a') => storage.drafts.has(uid) ? strokesOf(JSON.parse(storage.drafts.get(uid).data).data) : undefined;

async function openWorkspace() {
  const status = { isSaving: false, isRefreshing: false };
  const isLocalSavingRef = { current: false }, lastSaveCallRef = { current: 0 };
  const setIsLocalSaving = (value: boolean) => { isLocalSavingRef.current = status.isSaving = value; };
  const triggerDebouncedSync = vi.fn(), broadcastMessage = vi.fn();
  const render = () => {
    react.cursor = 0;
    const files = useDrawings(false);
    const { handleDrawingChange, saveDrawingNow } = useDrawingChangeHandler({
      activeDrawingId: files.activeDrawingUid, lastSaveCallRef,
      drawingsRef: files.drawingsRef, isDrawingSaved: files.isDrawingSaved,
      saveDrawing: files.saveDrawing, setDrawings: files.setDrawings,
      setIsLocalSaving, broadcastMessage, triggerDebouncedSync, isRefreshing: status.isRefreshing,
    });
    const { flushPendingSaves } = useAutoSave({
      view: 'drawings', activeDrawingId: files.activeDrawingUid, drawings: files.drawings, saveDrawing: saveDrawingNow,
      isLocalSavingRef, lastSaveCallRef, setIsLocalSaving, triggerDebouncedSync, broadcastMessage, syncDrafts: async () => {},
      flowchartsSaveTimeoutRef: { current: null }, flowchartEdits: createOpenFileEdits(), notes: [], flowcharts: [], nodes: [], edges: [],
    } as any);
    return { files, handleDrawingChange, flushPendingSaves };
  };
  const app = {
    status, triggerDebouncedSync, broadcastMessage,
    /** The callback the open canvas holds: it keeps the one of its own file until it is gone. */
    canvas: () => { const report = render().handleDrawingChange; return (...strokes: string[]) => { report(scene(strokes)); render(); }; },
    draw: (...strokes: string[]) => app.canvas()(...strokes),
    shown: (uid = 'a') => strokesOf(render().files.drawings.find(drawing => drawing.uid === uid)?.data),
    flush: () => render().flushPendingSaves(),
    warn: () => setIsLocalSaving(true),
    /** Opening a file from another view first drops the content it had. */
    unload: () => { render().files.setDrawings(files => files.map(file => ({ ...file, data: undefined as any }))); },
    open: async (uid: string) => {
      const loading = render().files.selectDrawing(uid);
      await wait(storage.loadTime);
      await loading;
      render();
    },
    /** Like Refresh or Restore version. */
    reload: async () => {
      status.isRefreshing = true;
      const loading = render().files.selectDrawing('a', { silent: true });
      render();
      await loading;
      status.isRefreshing = false;
      render();
    },
    /** What this tab does when another tab saved the same file. */
    followOtherTab: async () => { await render().files.selectDrawing('a', { silent: true, keepUnsaved: true }); render(); },
  };
  await app.open('a');
  return app;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000_000);
  vi.stubGlobal('sessionStorage', { getItem: () => null });
  react.slots = [];
  Object.assign(storage, { writes: [], saveTime: 10, loadTime: 100, isFull: false, isOffline: false, last: Promise.resolve() });
  storage.drafts.clear();
  storage.server = new Map([['a', scene(['stored'])], ['b', scene(['other'])]]);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('BUG-184 saving a Drawing', () => {
  it.each([[400, 50], [700, 100], [2000, 100], [2000, 1000]])('saves a stroke drawn while a save of %i ms runs (at %i ms)', async (saveTime, at) => {
    const app = await openWorkspace();
    storage.saveTime = saveTime;
    app.draw('stored', 'one');
    await wait(300 + at);
    app.draw('stored', 'one', 'two');
    await wait(10_000);
    expect(saved()).toEqual(['stored', 'one', 'two']);
    expect(app.triggerDebouncedSync).toHaveBeenCalledTimes(2);
    expect(app.broadcastMessage).toHaveBeenCalledTimes(2);
  });

  it.each([[2000, 3100], [2500, 3400], [2900, 3100], [1500, 3100]])('never puts an older stroke over a newer one (%i and %i ms after a save)', async (second, third) => {
    const app = await openWorkspace();
    app.draw('one');
    await wait(310);
    await wait(second);
    app.draw('one', 'two');
    await wait(third - second);
    app.draw('one', 'two', 'three');
    for (let time = 0; time < 5000; time += 10) {
      await wait(10);
      expect(app.shown()).toEqual(['one', 'two', 'three']);
    }
    expect(saved()).toEqual(['one', 'two', 'three']);
    expect(storage.writes.map(strokes => strokes.length)).toEqual([...storage.writes.map(strokes => strokes.length)].sort());
  });

  it.each([100, 500, 1000, 1400])('saves at least every 3 seconds while the user keeps drawing (a change every %i ms)', async every => {
    const app = await openWorkspace();
    const drawnAt: number[] = [];
    let longest = 0;
    for (let time = 0; time < 15_000; time += 20) {
      if (time % every === 0) { drawnAt.push(time); app.draw(...drawnAt.map(String)); }
      await wait(20);
      const oldestUnsaved = drawnAt[saved()?.length ?? 0];
      if (oldestUnsaved !== undefined) longest = Math.max(longest, time + 20 - oldestUnsaved);
    }
    expect(longest).toBeLessThanOrEqual(3000 + storage.saveTime + 20);
    expect(storage.writes.length).toBeLessThanOrEqual(1 + Math.ceil(15_000 / 1500));
  });

  it.each([[10, 305], [100, 350], [250, 400], [400, 350]])('warns on closing until the newest stroke is saved (save of %i ms, stroke at %i ms)', async (saveTime, at) => {
    const app = await openWorkspace();
    storage.saveTime = saveTime;
    app.draw('one');
    await wait(at);
    app.draw('one', 'two');
    for (let time = 0; time < 6000; time += 5) {
      expect(app.status.isSaving || saved()?.length === 2).toBe(true);
      await wait(5);
    }
    expect(app.status.isSaving).toBe(false);
  });

  it('tries again when a save fails, and keeps warning until then', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = await openWorkspace();
    storage.isFull = true;
    app.draw('one');
    await wait(8000);
    expect(app.status.isSaving).toBe(true);
    expect(app.triggerDebouncedSync).not.toHaveBeenCalled();
    storage.isFull = false;
    await wait(3010);
    expect(saved()).toEqual(['one']);
    expect(app.status.isSaving).toBe(false);
  });
});

describe('BUG-184 leaving a Drawing', () => {
  it('saves the newest strokes before another file opens, also when a save is running', async () => {
    const app = await openWorkspace();
    storage.saveTime = 400;
    app.draw('one');
    await wait(350);
    app.draw('one', 'two');
    const flushed = app.flush().then(() => saved());
    await wait(100);
    app.draw('one', 'two', 'three');
    await wait(5000);
    expect(await flushed).toEqual(['one', 'two', 'three']);
    expect(app.status.isSaving).toBe(false);
  });

  it('stops warning when nothing waits to be saved', async () => {
    const app = await openWorkspace();
    app.warn();
    await app.flush();
    expect(app.status.isSaving).toBe(false);
    expect(saved()).toBeUndefined();
  });

  it('saves what was drawn in the old file while the next one loads', async () => {
    const app = await openWorkspace();
    const opening = app.open('b');
    app.draw('one');
    await opening;
    await wait(5000);
    expect(saved('a')).toEqual(['one']);
    expect(saved('b')).toBeUndefined();
  });

  it('saves the last strokes of a canvas that is already gone, next to those of the new file', async () => {
    const app = await openWorkspace();
    const oldCanvas = app.canvas();
    await app.open('b');
    oldCanvas('one');
    app.draw('other', 'two');
    await wait(5000);
    expect(saved('a')).toEqual(['one']);
    expect(saved('b')).toEqual(['other', 'two']);
    expect(app.status.isSaving).toBe(false);
  });

  it('never saves a blank canvas over a file that is still loading', async () => {
    const app = await openWorkspace();
    app.unload();
    const opening = app.open('a');
    app.draw('one');
    await opening;
    expect(app.shown()).toEqual(['stored']);
    await wait(5000);
    expect(saved()).toBeUndefined();
    expect(app.status.isSaving).toBe(false);
  });
});

describe('BUG-184 reloading a Drawing', () => {
  it.each([
    ['before the reload', 0, 50],
    ['while it reloads', 50, 0],
  ])('keeps and saves a stroke drawn %s when the reload brings the stored content', async (_when, reloadFirst, drawFirst) => {
    const app = await openWorkspace();
    storage.server.set('a', scene(['stored'], 'new')); // the server signs image URLs again on every load
    let reloaded = reloadFirst ? app.reload() : undefined;
    await wait(reloadFirst);
    app.draw('stored', 'one');
    await wait(drawFirst);
    reloaded ??= app.reload();
    for (let time = 0; time < 5000; time += 10) {
      await wait(10);
      expect(app.shown()).toEqual(['stored', 'one']);
      expect(app.status.isSaving || saved()?.length === 2).toBe(true);
    }
    await reloaded;
    expect(saved()).toEqual(['stored', 'one']);
    expect(app.status.isSaving).toBe(false);
  });

  it('keeps warning when the file is left during a reload and a stroke is not saved yet', async () => {
    const app = await openWorkspace();
    storage.saveTime = 200;
    storage.loadTime = 1000;
    const reloaded = app.reload();
    app.draw('stored', 'one');
    const flushed = app.flush();
    await wait(100); // the save of the first stroke is running
    app.draw('stored', 'one', 'two');
    for (let time = 0; time < 5000; time += 10) {
      await wait(10);
      expect(app.status.isSaving || saved()?.length === 3).toBe(true);
    }
    await Promise.all([flushed, reloaded]);
    expect(saved()).toEqual(['stored', 'one', 'two']);
    expect(app.status.isSaving).toBe(false);
  });

  it('keeps a stroke that was saved after the reload began', async () => {
    const app = await openWorkspace();
    storage.saveTime = 200;
    storage.loadTime = 600;
    app.draw('stored', 'one');
    await wait(310); // its save is running
    const reloaded = app.reload();
    await wait(5000);
    await reloaded;
    expect(app.shown()).toEqual(['stored', 'one']);
    expect(saved()).toEqual(['stored', 'one']);
  });

  it('keeps and saves a stroke when the reload fails', async () => {
    const app = await openWorkspace();
    storage.isOffline = true;
    const reloaded = app.reload();
    await wait(50);
    app.draw('stored', 'one');
    await wait(5000);
    await reloaded;
    expect(app.shown()).toEqual(['stored', 'one']);
    expect(saved()).toEqual(['stored', 'one']);
  });

  it.each([
    ['before the reload', 0, 50],
    ['while it reloads', 50, 0],
  ])('does not save a stroke drawn %s over a restored version', async (_when, reloadFirst, drawFirst) => {
    const app = await openWorkspace();
    storage.server.set('a', scene(['restored']));
    let reloaded = reloadFirst ? app.reload() : undefined;
    await wait(reloadFirst);
    app.draw('stored', 'one');
    await wait(drawFirst);
    reloaded ??= app.reload();
    await wait(5000);
    await reloaded;
    expect(app.shown()).toEqual(['restored']);
    expect(saved()).toBeUndefined();
    expect(app.status.isSaving).toBe(false);
  });

  it('keeps unsaved strokes when another tab saves the same file', async () => {
    const app = await openWorkspace();
    app.draw('one');
    storage.drafts.set('a', { data: JSON.stringify({ data: scene(['other tab']) }), sync_pending: true });
    const followed = app.followOtherTab();
    await wait(200);
    await followed;
    expect(app.shown()).toEqual(['one']);
    await wait(5000);
    expect(saved()).toEqual(['one']);
  });

  it('shows what another tab saved when nothing here is unsaved', async () => {
    const app = await openWorkspace();
    storage.drafts.set('a', { data: JSON.stringify({ data: scene(['stored', 'other tab']) }), sync_pending: true });
    const followed = app.followOtherTab();
    await wait(200);
    await followed;
    expect(app.shown()).toEqual(['stored', 'other tab']);
  });
});
