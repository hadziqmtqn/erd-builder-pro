import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// BUG-202: runs the real Drawing hook and the real draft queue against a small server with the version rules of the real one.
const hooks = vi.hoisted(() => ({ slots: [] as any[], cursor: 0 }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useCallback: (fn: unknown) => fn,
  useEffect: () => {},
  useRef: (current: unknown) => (hooks.slots[hooks.cursor++] ??= { current }),
  useState: (initial: any) => {
    const slots = hooks.slots;
    const slot = hooks.cursor++;
    if (!(slot in slots)) slots[slot] = initial;
    return [slots[slot], (next: any) => { slots[slot] = typeof next === 'function' ? next(slots[slot]) : next; }];
  },
}));
vi.mock('sonner', () => ({ toast: { success: () => {}, info: () => {}, error: () => {} } }));

import { fakeIndexedDB } from '../lib/__tests__/fake-indexed-db';
import { localPersistence } from '../lib/localPersistence';
import { DraftType } from '../types';
import { useDrawings } from './useDrawings';
import { useSyncService } from './useSyncService';

const browser = fakeIndexedDB();
const files = new Map<string, any>();
/** Answers for the next times a file is read; without one the server answers normally. */
let answers: (() => Response | Promise<Response>)[] = [];
let saves: number[] = [];

const serverError = () => Response.json({ error: 'Internal server error' }, { status: 500 });
const offline = () => { throw new TypeError('Failed to fetch'); };

async function serve(url: string, init: RequestInit = {}): Promise<Response> {
  const [, , , uid] = url.split('/');
  const file = files.get(uid);
  if (init.method !== 'PUT') {
    if (url.includes('?')) return Response.json({ data: [...files.values()].map(({ data, version, ...listed }) => listed), total: files.size });
    const answer = answers.shift();
    if (answer) return answer();
    return file ? Response.json(file) : Response.json({ error: 'Not found' }, { status: 404 });
  }
  const body = JSON.parse(String(init.body));
  const isRefused = body.expectedVersion !== undefined && body.expectedVersion !== file.version;
  saves.push(isRefused ? 409 : 200);
  if (isRefused) return Response.json({ currentVersion: file.version }, { status: 409 });
  Object.assign(file, { data: body.data, version: file.version + 1 });
  return Response.json(file);
}

const settle = async () => { for (let turn = 0; turn < 30; turn++) await new Promise(resolve => setImmediate(resolve)); };

function page() {
  const slots: any[] = [];
  const render = () => {
    Object.assign(hooks, { slots, cursor: 0 });
    return { ...useDrawings(false), sync: useSyncService(true).syncDrafts };
  };
  return {
    render,
    open: async (uid: string) => { await render().selectDrawing(uid); await settle(); },
    reload: async (uid: string) => { await render().selectDrawing(uid, { silent: true }); await settle(); },
    /** The content of the file on screen; null when no file is open. */
    shows: () => {
      const { activeDrawingUid, drawings } = render();
      return activeDrawingUid === null ? null : drawings.find(drawing => drawing.uid === activeDrawingUid)?.data;
    },
    failure: () => render().drawingLoadFailure ?? null,
    /** What every save path does: writes the file as the page holds it, then uploads. */
    saveAndUpload: async (uid: string, data?: string) => {
      const file = render().drawings.find(drawing => drawing.uid === uid);
      if (file) await render().saveDrawing(data === undefined ? file : { ...file, data });
      await render().sync();
      await settle();
    },
  };
}

beforeEach(() => {
  browser.clear();
  answers = [];
  saves = [];
  files.clear();
  files.set('f1', { id: 1, uid: 'f1', title: 'File', project_id: 3, version: 1, data: 'three strokes' });
  files.set('f2', { id: 2, uid: 'f2', title: 'Other', project_id: 3, version: 1, data: 'other strokes' });
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key) });
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('indexedDB', browser);
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => serve(url, init));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('BUG-202 a Drawing that could not be loaded', () => {
  const failures: [string, () => Response][] = [
    ['the server fails', serverError],
    ['there are too many requests', () => new Response('{}', { status: 429 })],
    ['the connection is lost', offline],
    ['a proxy answers with a page', () => new Response('<html></html>')],
  ];

  it.each(failures)('is not opened as an empty file when %s', async (_when, answer) => {
    const tab = page();
    answers = [answer];
    await tab.open('f1');
    expect(tab.shows()).toBeNull();
    expect(tab.failure()).toEqual({ uid: 'f1', reason: 'failed' });
    await tab.saveAndUpload('f1');
    expect(saves).toEqual([]);
    expect(files.get('f1').data).toBe('three strokes');
  });

  it.each(failures)('is not saved when it is listed and %s', async (_when, answer) => {
    const tab = page();
    await tab.render().fetchDrawings();
    answers = [answer];
    await tab.open('f1');
    expect(tab.shows()).toBeNull();
    await tab.saveAndUpload('f1');
    expect(saves).toEqual([]);
    expect(files.get('f1').data).toBe('three strokes');
  });

  it('shows the content of the file once trying again works, and saves from there', async () => {
    const tab = page();
    answers = [serverError, offline];
    await tab.open('f1');
    await tab.open('f1');
    expect(tab.failure()?.reason).toBe('failed');
    await tab.open('f1');
    expect(tab.failure()).toBeNull();
    expect(tab.shows()).toBe('three strokes');
    await tab.saveAndUpload('f1', 'four strokes');
    expect(saves).toEqual([200]);
    expect(files.get('f1').data).toBe('four strokes');
  });

  it.each([
    ['does not exist', () => { files.delete('f1'); }],
    ['is in the Trash', () => { files.get('f1').is_deleted = true; }],
  ])('says so when the file %s', async (_when, change) => {
    change();
    const tab = page();
    await tab.open('f1');
    expect(tab.shows()).toBeNull();
    expect(tab.failure()).toEqual({ uid: 'f1', reason: 'missing' });
  });

  it('does not leave the previous file open, nor changes it', async () => {
    const tab = page();
    await tab.open('f2');
    answers = [serverError];
    await tab.open('f1');
    expect(tab.shows()).toBeNull();
    await tab.open('f2');
    expect(tab.shows()).toBe('other strokes');
    expect(tab.failure()).toBeNull();
  });
});

describe('BUG-202 what still opens', () => {
  it.each([[''], ['[]'], [null]])('a Drawing that is really empty (%j)', async data => {
    files.get('f1').data = data;
    const tab = page();
    await tab.open('f1');
    expect(tab.shows()).toBe(data ?? '');
    expect(tab.failure()).toBeNull();
    await tab.saveAndUpload('f1', 'first stroke');
    expect(files.get('f1').data).toBe('first stroke');
  });

  it.each([['the server fails', serverError], ['the connection is lost', offline]])('a draft that was not sent yet, when %s', async (_when, answer) => {
    await localPersistence.saveDraft(DraftType.DRAWINGS, 'f1', JSON.stringify({ title: 'File', data: 'unsent strokes' }), true, { version: 1, draftAt: null });
    const tab = page();
    answers = [answer];
    await tab.open('f1');
    expect(tab.shows()).toBe('unsent strokes');
    expect(tab.failure()).toBeNull();
    await tab.saveAndUpload('f1', 'more unsent strokes');
    expect(files.get('f1').data).toBe('more unsent strokes');
  });

  it('the copy saved last in this browser without a connection, but never over a newer version', async () => {
    const before = page();
    await before.open('f1');
    await before.saveAndUpload('f1', 'four strokes');
    Object.assign(files.get('f1'), { data: 'teammate', version: 3 });
    const tab = page();
    answers = [offline];
    await tab.open('f1');
    expect(tab.shows()).toBe('four strokes');
    saves = [];
    await tab.saveAndUpload('f1', 'five strokes');
    expect(saves).toEqual([409]);
    expect(files.get('f1').data).toBe('teammate');
  });
});

describe('BUG-202 answers that arrive in another order', () => {
  /** An answer that is given only when the test says so. */
  const held = () => {
    let give = (_response: Response) => {};
    const response = new Promise<Response>(resolve => { give = resolve; });
    return { answer: () => response, give };
  };

  it.each([[0, 1], [1, 0]])('keeps the file open when it was read twice and one of them failed (failure at %i)', async failing => {
    const tab = page();
    const both = [held(), held()];
    answers = both.map(item => item.answer);
    const opens = [tab.open('f1'), tab.open('f1')];
    await settle();
    const ok = 1 - failing;
    both[ok].give(Response.json(files.get('f1')));
    await opens[ok];
    tab.render();
    both[failing].give(serverError());
    await opens[failing];
    expect(tab.shows()).toBe('three strokes');
    expect(tab.failure()).toBeNull();
  });

  it('ignores a failure of a file that was left for another one', async () => {
    const tab = page();
    const slow = held();
    answers = [slow.answer];
    const first = tab.open('f1');
    await settle();
    await tab.open('f2');
    slow.give(serverError());
    await first;
    expect(tab.shows()).toBe('other strokes');
    expect(tab.failure()).toBeNull();
  });

  it('does not open an empty file when a reload fails before the content was there', async () => {
    const tab = page();
    await tab.render().fetchDrawings();
    answers = [serverError];
    await tab.reload('f1');
    expect(tab.render().drawings.find(drawing => drawing.uid === 'f1')?.data).toBeUndefined();
  });
});
