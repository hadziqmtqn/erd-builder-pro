import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Coming back to a tab with an open Drawing, with the real hooks, drafts and version rules (BUG-184, BUG-185).
const hooks = vi.hoisted(() => ({ slots: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useCallback: (fn: unknown) => fn,
  useEffect: (effect: () => void) => { hooks.effects.push(effect); },
  useRef: (current: unknown) => (hooks.slots[hooks.cursor++] ??= { current }),
  useState: (initial: any) => {
    const slots = hooks.slots;
    const slot = hooks.cursor++;
    if (!(slot in slots)) slots[slot] = typeof initial === 'function' ? initial() : initial;
    return [slots[slot], (next: any) => { slots[slot] = typeof next === 'function' ? next(slots[slot]) : next; }];
  },
}));
vi.mock('sonner', () => ({ toast: { success: () => {}, info: () => {}, error: () => {}, dismiss: () => {} } }));

import { fakeIndexedDB } from '../lib/__tests__/fake-indexed-db';
import { localPersistence } from '../lib/localPersistence';
import { ShownDocuments } from '../lib/shown-documents';
import { DraftType } from '../types';
import { useDrawings } from './useDrawings';
import { useFocusSync, type UseFocusSyncParams } from './useFocusSync';
import { useSyncService } from './useSyncService';

const MINUTE = 60_000;
const browser = fakeIndexedDB();
let file: { id: number; uid: string; title: string; project_id: number; version: number; data: string };
let saves: number[];
let shown: ShownDocuments;
let slots: any[];
/** What happens while the server answers the next load; it throws when that load fails. */
let duringLoad: (() => void) | null;
let loads: number;

async function serve(_url: string, init: RequestInit = {}): Promise<Response> {
  if (init.method !== 'PUT') {
    loads += 1;
    const answer = { ...file };
    duringLoad?.();
    return Response.json(answer);
  }
  const { data, expectedVersion } = JSON.parse(String(init.body));
  if (expectedVersion !== file.version) {
    saves.push(409);
    return Response.json({ currentVersion: file.version }, { status: 409 });
  }
  saves.push(200);
  Object.assign(file, { data, version: file.version + 1 });
  return Response.json(file);
}
const settle = async () => { for (let turn = 0; turn < 40; turn++) await new Promise(resolve => setImmediate(resolve)); };

function tab() {
  Object.assign(hooks, { slots, cursor: 0 });
  return { ...useDrawings(false, shown), sync: useSyncService(true).syncDrafts };
}
const canvas = () => tab().drawings.find(drawing => drawing.uid === 'f1')!;
const draw = (data: string) => tab().setDrawings(all => all.map(drawing => ({ ...drawing, data })));
async function save() {
  await tab().saveDrawing(canvas());
  await tab().sync();
  await settle();
}
async function comeBack() {
  loads = 0;
  hooks.effects.length = 0;
  Object.assign(hooks, { slots: [], cursor: 0 });
  useFocusSync({
    isOnline: true, isAuthenticated: true, isPublicView: false, isRefreshing: false, isSyncing: false, isLocalSaving: false,
    view: 'drawings', activeDiagramId: null, activeNoteUid: null, activeDrawingId: 'f1', activeFlowchartId: null,
    selectNote: vi.fn(), selectDrawing: (uid: string, options: any) => tab().selectDrawing(uid, options), selectFlowchart: vi.fn(),
    notes: [], drawings: [{ uid: 'f1', updated_at: new Date(Date.now() + 60 * MINUTE).toISOString() }], flowcharts: [],
    setIsRefreshing: vi.fn(), getContentVersion: () => 0, lastSaveCallRef: { current: 0 }, refreshActiveDocument: vi.fn(), shownDocuments: shown,
  } as unknown as UseFocusSyncParams);
  hooks.effects.forEach(effect => effect());
  window.dispatchEvent(new Event('blur'));
  vi.setSystemTime(Date.now() + 2 * MINUTE);
  window.dispatchEvent(new Event('focus'));
  await settle();
  expect(loads).toBe(1);
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: 10 * MINUTE });
  browser.clear();
  file = { id: 1, uid: 'f1', title: 'File', project_id: 3, version: 1, data: 'first' };
  saves = [];
  slots = [];
  duringLoad = null;
  loads = 0;
  shown = new ShownDocuments();
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key) });
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible', activeElement: null }));
  vi.stubGlobal('indexedDB', browser);
  vi.stubGlobal('fetch', serve);
  vi.spyOn(console, 'warn').mockImplementation(() => {});

  // This tab drew one stroke and uploaded it: the server went from version 1 to 2.
  await tab().selectDrawing('f1', { silent: true });
  draw('one');
  await save();
  expect([saves, file.version]).toEqual([[200], 2]);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('coming back to an open Drawing', () => {
  it('accepts a stroke drawn while the file loads again, because nobody else saved', async () => {
    duringLoad = () => draw('one, two');
    await comeBack();
    duringLoad = null;
    expect(canvas().data).toBe('one, two');
    await save();
    expect([saves, file.data]).toEqual([[200, 200], 'one, two']);
  });

  it('accepts the next stroke when the file could not be loaded again', async () => {
    duringLoad = () => { throw new TypeError('offline'); };
    await comeBack();
    duringLoad = null;
    draw('one, two');
    await save();
    expect([saves, file.data]).toEqual([[200, 200], 'one, two']);
  });

  it('still refuses that stroke when a teammate saved meanwhile', async () => {
    Object.assign(file, { data: 'teammate', version: 3 });
    duringLoad = () => { throw new TypeError('offline'); };
    await comeBack();
    duringLoad = null;
    draw('one, two');
    await save();
    expect([saves, file.data]).toEqual([[200, 409], 'teammate']);
  });

  it('keeps a stroke that was saved after the uploaded draft was read', async () => {
    const getDraft = localPersistence.getDraft.bind(localPersistence);
    vi.spyOn(localPersistence, 'getDraft').mockImplementationOnce(async (type, id) => {
      const uploaded = await getDraft(type, id);
      draw('one, two');
      await tab().saveDrawing(canvas());
      return uploaded;
    });
    await comeBack();
    expect((await localPersistence.getDraft(DraftType.DRAWINGS, 'f1'))?.sync_pending).toBe(true);
    await tab().sync();
    await settle();
    expect([saves, file.data]).toEqual([[200, 200], 'one, two']);
  });
});
