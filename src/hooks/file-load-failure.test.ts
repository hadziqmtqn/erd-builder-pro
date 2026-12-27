import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// BUG-204: the real Flowchart and Note hooks and the real draft queue, against a small server with the version rules of the
// real one. `useDrawings.load-failure.test.ts` does the same for a Drawing.
const hooks = vi.hoisted(() => ({ slots: [] as any[], cursor: 0 }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useCallback: (fn: unknown) => fn,
  useEffect: () => {},
  useRef: (current: unknown) => (hooks.slots[hooks.cursor++] ??= { current }),
  useState: (initial: any) => {
    const slots = hooks.slots;
    const slot = hooks.cursor++;
    if (!(slot in slots)) slots[slot] = typeof initial === 'function' ? initial() : initial;
    return [slots[slot], (next: any) => { slots[slot] = typeof next === 'function' ? next(slots[slot]) : next; }];
  },
}));
vi.mock('sonner', () => ({ toast: { success: () => {}, info: () => {}, error: () => {} } }));

import { fakeIndexedDB } from '../lib/__tests__/fake-indexed-db';
import { localPersistence } from '../lib/localPersistence';
import { DraftType } from '../types';
import { useFlowcharts } from './useFlowcharts';
import { useNotes } from './useNotes';
import { useSyncService } from './useSyncService';

const browser = fakeIndexedDB();
const files = new Map<string, any>();
/** Answers for the next times a file is read; without one the server answers normally. */
let answers: (() => Response | Promise<Response>)[] = [];
let saves: number[] = [];

const serverError = () => Response.json({ error: 'Internal server error' }, { status: 500 });
const offline = () => { throw new TypeError('Failed to fetch'); };
const settle = async () => { for (let turn = 0; turn < 30; turn++) await new Promise(resolve => setImmediate(resolve)); };

async function serve(url: string, init: RequestInit = {}): Promise<Response> {
  const [, , , uid] = url.split('/');
  const file = files.get(uid);
  if (init.method !== 'PUT') {
    if (url.includes('?')) return Response.json({ data: [...files.values()].map(({ data, content, version, ...listed }) => listed), total: files.size });
    const answer = answers.shift();
    if (answer) return answer();
    return file ? Response.json(file) : Response.json({ error: 'Not found' }, { status: 404 });
  }
  const { expectedVersion, ...body } = JSON.parse(String(init.body));
  const isRefused = expectedVersion !== undefined && expectedVersion !== file.version;
  saves.push(isRefused ? 409 : 200);
  if (isRefused) return Response.json({ currentVersion: file.version }, { status: 409 });
  Object.assign(file, body, { version: file.version + 1 });
  return Response.json(file);
}

const kinds = {
  Flowchart: {
    type: DraftType.FLOWCHART, field: 'data',
    use: () => {
      const hook = useFlowcharts(false) as any;
      return { list: hook.flowcharts, active: hook.activeFlowchartId, setActive: hook.setActiveFlowchartId, setList: hook.setFlowcharts, fetch: hook.fetchFlowcharts, select: hook.selectFlowchart, save: hook.saveFlowchart, failure: hook.flowchartLoadFailure, isLoading: hook.isItemLoading };
    },
  },
  Note: {
    type: DraftType.NOTES, field: 'content',
    use: () => {
      const hook = useNotes(false) as any;
      return { list: hook.notes, active: hook.activeNoteUid, setActive: hook.setActiveNoteUid, setList: hook.setNotes, fetch: hook.fetchNotes, select: hook.selectNote, save: hook.saveNote, failure: hook.noteLoadFailure, isLoading: hook.isItemLoading };
    },
  },
};

function page({ use, field }: typeof kinds[keyof typeof kinds]) {
  const slots: any[] = [];
  const render = () => {
    Object.assign(hooks, { slots, cursor: 0 });
    return { ...use(), sync: useSyncService(true).syncDrafts };
  };
  const find = (uid: string) => render().list.find((file: any) => file.uid === uid);
  return {
    render,
    list: async () => { await render().fetch(); await settle(); },
    /** What `useFlowchartNavigation` and `useNoteNavigation` do for a click. */
    open: async (uid: string) => {
      render().setActive(uid);
      if (field === 'data') render().setList((all: any[]) => all.map(file => file.uid === uid ? { ...file, data: undefined } : file));
      const result = await render().select(uid).catch(() => {});
      await settle();
      return result;
    },
    reload: async (uid: string) => { await render().select(uid, { silent: true }).catch(() => {}); await settle(); },
    /** The content on screen; null when no file is open. */
    shows: () => {
      const { active } = render();
      return active === null ? null : find(active)?.[field];
    },
    activeUid: () => render().active,
    failure: () => render().failure ?? null,
    isLoading: () => render().isLoading,
    saveAndUpload: async (uid: string, content?: string) => {
      const file = find(uid);
      if (file) await render().save(content === undefined ? file : { ...file, [field]: content });
      await render().sync();
      await settle();
    },
  };
}
/** An answer that is given only when the test says so. */
const held = () => {
  let give = (_response: Response) => {};
  const response = new Promise<Response>(resolve => { give = resolve; });
  return { answer: () => response, give };
};

beforeEach(() => {
  browser.clear();
  answers = [];
  saves = [];
  files.clear();
  for (const [id, uid, content] of [[1, 'f1', 'three symbols'], [2, 'f2', 'other symbols']]) {
    files.set(String(uid), { id, uid, title: 'File', project_id: 3, version: 1, data: content, content });
  }
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key) });
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('indexedDB', browser);
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => serve(url, init));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const failures: [string, () => Response][] = [
  ['the server fails', serverError],
  ['the connection is lost', offline],
  ['a proxy answers with a page', () => new Response('<html></html>')],
];

describe.each(Object.entries(kinds))('BUG-204 a %s that could not be loaded', (_name, kind) => {
  const content = () => files.get('f1')[kind.field];

  it.each(failures)('is not opened nor saved when it is listed and %s', async (_when, answer) => {
    const tab = page(kind);
    await tab.list();
    answers = [answer];
    expect(await tab.open('f1')).toBe(false);
    expect(tab.shows()).toBeNull();
    expect(tab.failure()).toEqual({ uid: 'f1', reason: 'failed' });
    expect(tab.isLoading()).toBe(false);
    if (kind.field === 'data') await tab.saveAndUpload('f1');
    expect(saves).toEqual([]);
    expect(content()).toBe('three symbols');
  });

  it.each(failures)('says so when it is not listed and %s', async (_when, answer) => {
    const tab = page(kind);
    answers = [answer];
    await tab.open('f1');
    expect(tab.shows()).toBeNull();
    expect(tab.failure()).toEqual({ uid: 'f1', reason: 'failed' });
  });

  it('shows its content once trying again works, and saves from there', async () => {
    const tab = page(kind);
    await tab.list();
    answers = [serverError, offline];
    await tab.open('f1');
    await tab.open('f1');
    expect(tab.failure()?.reason).toBe('failed');
    expect(await tab.open('f1')).not.toBe(false);
    expect(tab.failure()).toBeNull();
    expect(tab.shows()).toBe('three symbols');
    await tab.saveAndUpload('f1', 'four symbols');
    expect(saves).toEqual([200]);
    expect(content()).toBe('four symbols');
  });

  it.each([
    ['does not exist', () => { files.delete('f1'); }],
    ['is in the Trash', () => { files.get('f1').is_deleted = true; }],
  ])('is not found when the file %s', async (_when, change) => {
    const tab = page(kind);
    await tab.list();
    change();
    await tab.open('f1');
    expect(tab.shows()).toBeNull();
    expect(tab.failure()).toEqual({ uid: 'f1', reason: 'missing' });
  });

  it('still opens when it is really empty', async () => {
    Object.assign(files.get('f1'), { data: '', content: '' });
    const tab = page(kind);
    await tab.open('f1');
    expect(tab.shows()).toBe('');
    expect(tab.failure()).toBeNull();
    await tab.saveAndUpload('f1', 'first symbol');
    expect(content()).toBe('first symbol');
  });

  it.each(failures)('still opens its draft that was not sent yet when %s', async (_when, answer) => {
    await localPersistence.saveDraft(kind.type, 'f1', JSON.stringify({ title: 'File', project_id: 3, [kind.field]: 'unsent' }), true, { version: 1, draftAt: null });
    const tab = page(kind);
    await tab.list();
    answers = [answer];
    await tab.open('f1');
    expect(tab.shows()).toBe('unsent');
    expect(tab.failure()).toBeNull();
    await tab.saveAndUpload('f1', 'more unsent');
    expect(content()).toBe('more unsent');
  });

  it('keeps what is on screen when a silent reload fails', async () => {
    const tab = page(kind);
    await tab.open('f1');
    for (const answer of [serverError, offline]) {
      answers = [answer];
      await tab.reload('f1');
      expect(tab.shows()).toBe('three symbols');
      expect(tab.failure()).toBeNull();
    }
  });

  it.each([['fails', serverError], ['arrives', () => Response.json(files.get('f1'))]])('ignores its answer that %s after another file was opened', async (_how, answer) => {
    const tab = page(kind);
    await tab.list();
    const slow = held(), next = held();
    answers = [slow.answer, next.answer];
    const first = tab.open('f1');
    await settle();
    const second = tab.open('f2');
    await settle();
    slow.give(answer());
    // Not `undefined`: the navigation would note f1 as the loaded file, and edits of f2 would not be saved.
    expect(await first).toBe(false);
    expect(tab.activeUid()).toBe('f2');
    // An empty canvas that no longer counts as loading could be edited.
    expect(tab.isLoading()).toBe(true);
    next.give(Response.json(files.get('f2')));
    await second;
    expect(tab.shows()).toBe('other symbols');
    expect(tab.failure()).toBeNull();
    expect(tab.isLoading()).toBe(false);
  });
});

describe('BUG-204 a Flowchart that is opened twice at once', () => {
  it.each([[0, 1], [1, 0]])('stays open when one of the answers fails (answer %i)', async failing => {
    const tab = page(kinds.Flowchart);
    await tab.list();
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
    expect(tab.shows()).toBe('three symbols');
    expect(tab.failure()).toBeNull();
  });
});

it('BUG-204 keeps the text of a Note that is already in this page when loading it again fails', async () => {
  const tab = page(kinds.Note);
  await tab.open('f1');
  await tab.open('f2');
  answers = [serverError];
  await tab.open('f1');
  expect(tab.shows()).toBe('three symbols');
  expect(tab.failure()).toBeNull();
});
