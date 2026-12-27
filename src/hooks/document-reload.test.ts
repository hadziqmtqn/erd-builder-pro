import { beforeEach, describe, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({ slots: [] as any[], cursor: 0 }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useCallback: (fn: unknown) => fn,
  useEffect: () => {},
  useRef: (value: unknown) => ({ current: value }),
  useState: (initial: any) => {
    const slot = hooks.cursor++;
    if (!(slot in hooks.slots)) hooks.slots[slot] = typeof initial === 'function' ? initial() : initial;
    return [hooks.slots[slot], (next: any) => { hooks.slots[slot] = typeof next === 'function' ? next(hooks.slots[slot]) : next; }];
  },
}));
const store = vi.hoisted(() => ({ draft: null as any }));
vi.mock('../lib/localPersistence', () => ({ localPersistence: {
  getDraft: async () => store.draft,
  hasPendingSync: async () => Boolean(store.draft?.sync_pending),
} }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/titleCache', () => ({ saveTitleCache: vi.fn(), saveContentCache: vi.fn() }));

import { ShownDocuments } from '../lib/shown-documents';
import { DraftType } from '../types';
import { useFlowcharts } from './useFlowcharts';
import { useNotes } from './useNotes';

let shown: ShownDocuments;
/** A file that is open at version 5 with content `mine`; `answer` ends the running reload with what the server sent. */
const notes = {
  type: DraftType.NOTES,
  hook: () => { hooks.cursor = 0; return useNotes(false, shown) as any; },
  open: () => notes.hook().setNotes([{ id: 1, uid: 'file', title: 'Plan', content: 'mine' }]),
  reload: () => { const hook = notes.hook(); return hook.selectNote('file', { silent: true, contentVersionAtStart: hook.getContentVersion() }); },
  edit: () => { const hook = notes.hook(); hook.bumpContentVersion(); hook.setNotes((all: any[]) => all.map(n => ({ ...n, content: 'edited' }))); },
  shown: () => notes.hook().notes[0].content,
  file: () => notes.hook().notes[0],
  server: (version: number, content: string, extra = {}) => ({ id: 1, uid: 'file', title: 'Plan', content, version, ...extra }),
  draft: (content: string) => JSON.stringify({ title: 'Plan', content }),
};
const flowcharts = {
  type: DraftType.FLOWCHART,
  hook: () => { hooks.cursor = 0; return useFlowcharts(false, shown) as any; },
  open: () => flowcharts.hook().setFlowcharts([{ id: 1, uid: 'file', title: 'Plan', data: 'mine' }]),
  reload: () => flowcharts.hook().selectFlowchart('file', { silent: true }),
  edit: () => { const hook = flowcharts.hook(); if (hook.flowchartEdits) hook.flowchartEdits.revision += 1; hook.setFlowcharts((all: any[]) => all.map(f => ({ ...f, data: 'edited' }))); },
  shown: () => flowcharts.hook().flowcharts[0].data,
  file: () => flowcharts.hook().flowcharts[0],
  server: (version: number, data: string, extra = {}) => ({ id: 1, uid: 'file', title: 'Plan', data, version, ...extra }),
  draft: (data: string) => JSON.stringify({ title: 'Plan', data }),
};

let answer: (file: unknown) => void;
let fail: () => void;
let events: EventTarget;
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve, 0)); };

beforeEach(() => {
  hooks.slots = [];
  store.draft = null;
  shown = new ShownDocuments();
  for (const type of [DraftType.NOTES, DraftType.FLOWCHART]) shown.showServer(type, 'file', { version: 5 });
  const storage = new Map<string, string>();
  vi.stubGlobal('sessionStorage', { getItem: () => null });
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, value); } });
  events = new EventTarget();
  vi.stubGlobal('window', events);
  vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => {
    answer = file => resolve(Response.json(file));
    fail = () => resolve(new Response('{}', { status: 500 }));
  })));
});

describe.each([['Note', notes], ['Flowchart', flowcharts]] as const)('refreshing an open %s (BUG-191)', (_name, file) => {
  const basedOn = () => shown.version(file.type, 'file');

  it('keeps an edit made meanwhile and does not count the newer version as seen, so the save is refused', async () => {
    file.open();
    const reload = file.reload();
    await settle();
    file.edit();
    answer(file.server(6, 'theirs', { title: 'Renamed', access_role: 'editor' }));
    await reload;
    await settle();
    expect(file.shown()).toBe('edited');
    expect(file.file()).toMatchObject({ title: 'Renamed', access_role: 'editor' });
    expect(await basedOn()).toBe(5);
  });

  it('shows the newer version and builds on it when nothing was edited', async () => {
    const replaced = vi.fn();
    events.addEventListener('workspace:file-content-replaced', event => replaced((event as CustomEvent).detail.uid));
    file.open();
    const reload = file.reload();
    await settle();
    answer(file.server(6, 'theirs'));
    await reload;
    await settle();
    expect(file.shown()).toBe('theirs');
    expect(await basedOn()).toBe(6);
    expect(replaced).toHaveBeenCalledExactlyOnceWith('file');
  });

  it('shows a draft that is not uploaded, still based on the older version', async () => {
    file.open();
    store.draft = { sync_pending: true, base_version: 5, updated_at: 1, data: file.draft('drafted') };
    const reload = file.reload();
    await settle();
    answer(file.server(6, 'theirs'));
    await reload;
    await settle();
    expect(file.shown()).toBe('drafted');
    expect(await basedOn()).toBe(5);
  });

  it('ignores an answer from before this browser saved', async () => {
    file.open();
    const reload = file.reload();
    await settle();
    answer(file.server(4, 'before my save'));
    await reload;
    await settle();
    expect(file.shown()).toBe('mine');
    expect(await basedOn()).toBe(5);
  });
});

it.each([['Note', notes], ['Flowchart', flowcharts]] as const)('keeps an edit of a %s made while a refresh fails, also with an older draft that waits (BUG-191)', async (_name, file) => {
  file.open();
  store.draft = { sync_pending: true, base_version: 5, updated_at: 1, data: file.draft('drafted') };
  const reload = file.reload();
  await settle();
  file.edit();
  fail();
  await reload;
  await settle();
  expect(file.shown()).toBe('edited');
  expect(await shown.version(file.type, 'file')).toBe(5);
});

describe('refreshing while the last edit is still on its way (BUG-191)', () => {
  it.each([
    ['Note', notes, () => notes.hook().noteEdits], ['Flowchart', flowcharts, () => flowcharts.hook().flowchartEdits],
  ] as const)('keeps an edit of a %s that is not in its draft yet', async (_name, file, edits) => {
    file.open();
    edits().waiting = 'file';
    const reload = file.reload();
    await settle();
    answer(file.server(6, 'theirs'));
    await reload;
    await settle();
    expect(file.shown()).toBe('mine');
    expect(await shown.version(file.type, 'file')).toBe(5);
  });

  it('asks the Note editor for typing it has not reported yet', async () => {
    notes.open();
    events.addEventListener('workspace:report-note-typing', () => notes.edit());
    const reload = notes.reload();
    await settle();
    answer(notes.server(6, 'theirs'));
    await reload;
    await settle();
    expect(notes.shown()).toBe('edited');
    expect(await shown.version(DraftType.NOTES, 'file')).toBe(5);
  });
});

it('shows a note that is opened even when the note before it was edited meanwhile (BUG-191)', async () => {
  const hook = notes.hook();
  hook.setNotes([{ id: 1, uid: 'file', title: 'Plan' }]);
  const opening = notes.hook().selectNote('file', { contentVersionAtStart: hook.getContentVersion() });
  await settle();
  notes.hook().bumpContentVersion();
  answer(notes.server(6, 'theirs'));
  await opening;
  expect(notes.shown()).toBe('theirs');
});
