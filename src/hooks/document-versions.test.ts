import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// BUG-185: two people, tabs or panes work on one file. Every "editor" below is its own set of hooks, as a tab, a split
// view pane and the page behind it are, and all editors of one browser share its IndexedDB and localStorage.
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
const toasts = vi.hoisted(() => new Map<string, any>());
vi.mock('sonner', () => ({ toast: {
  success: () => {}, info: () => {},
  error: (title: string, options?: any) => { toasts.set(options?.id ?? title, { title, ...options }); },
} }));

import { apiFetch } from '../lib/api';
import { fakeIndexedDB } from '../lib/__tests__/fake-indexed-db';
import { localPersistence } from '../lib/localPersistence';
import { ShownDocuments } from '../lib/shown-documents';
import { DraftType } from '../types';
import { useDrawings } from './useDrawings';
import { useFlowcharts } from './useFlowcharts';
import { useNotes } from './useNotes';
import { useReplaceActiveDocument, type ReplaceableDocument } from './useReplaceActiveDocument';
import { useSyncService } from './useSyncService';

const kinds = {
  notes: { field: 'content', use: (shown: ShownDocuments) => { const all = useNotes(false, shown); return { files: all.notes, select: all.selectNote, save: all.saveNote, rename: all.updateNote, create: all.createNote }; } },
  drawings: { field: 'data', use: (shown: ShownDocuments) => { const all = useDrawings(false, shown); return { files: all.drawings, select: all.selectDrawing, save: all.saveDrawing, rename: all.updateDrawing, create: all.createDrawing, setFiles: all.setDrawings, isSaved: all.isDrawingSaved }; } },
  flowcharts: { field: 'data', use: (shown: ShownDocuments) => { const all = useFlowcharts(false, shown); return { files: all.flowcharts, select: all.selectFlowchart, save: all.saveFlowchart, rename: all.updateFlowchart, create: all.createFlowchart }; } },
};
type Kind = keyof typeof kinds;

const browser = fakeIndexedDB();
const server = { files: new Map<string, any>(), saves: [] as number[], duringSave: null as null | (() => Promise<void>) };

/** The version rules of the server's PUT routes: content needs the current version, a rename always adds one. */
async function serve(url: string, init: RequestInit = {}): Promise<Response> {
  const [, , route, uid] = url.split('/');
  const body = init.body ? JSON.parse(String(init.body)) : {};
  if (init.method === 'POST') {
    const file = { id: 90, version: 1, ...body };
    server.files.set(file.uid, file);
    return Response.json(file);
  }
  const file = server.files.get(uid);
  if (init.method !== 'PUT') return Response.json(file);
  const field = kinds[route as Kind].field;
  if (body[field] === undefined) {
    Object.assign(file, { title: body.title, version: file.version + 1 });
    return Response.json(file);
  }
  if (body.expectedVersion !== undefined && body.expectedVersion !== file.version) {
    server.saves.push(409);
    return Response.json({ currentVersion: file.version }, { status: 409 });
  }
  server.saves.push(200);
  Object.assign(file, { [field]: body[field], version: file.version + 1 });
  const saved = { ...file };
  await server.duringSave?.();
  return Response.json(saved);
}

const settle = async () => { for (let turn = 0; turn < 30; turn++) await new Promise(resolve => setImmediate(resolve)); };

/** One tab or pane with the file's own hooks and draft queue. */
function editor(kind: Kind) {
  const slots: any[] = [];
  const shown = new ShownDocuments();
  const render = () => {
    Object.assign(hooks, { slots, cursor: 0 });
    return { ...kinds[kind].use(shown), sync: useSyncService(true).syncDrafts };
  };
  const file = () => render().files.find((item: any) => item.uid === 'f1') as any;
  return {
    open: async () => { await render().select('f1', { silent: true }); await settle(); },
    shows: () => file()?.[kinds[kind].field],
    type: async (content: string) => { await render().save({ ...file(), [kinds[kind].field]: content }); },
    sync: async () => { await render().sync(); await settle(); },
    rename: async (title: string) => { await render().rename('f1', title); await settle(); },
    render,
    shown,
    /** The feature's whole hook, with this editor's state. */
    as: <T,>(use: (shown: ShownDocuments) => T): T => { Object.assign(hooks, { slots, cursor: 0 }); return use(shown); },
  };
}

const teammateSaves = (kind: Kind, content: string) => {
  const file = server.files.get('f1');
  Object.assign(file, { [kinds[kind].field]: content, version: file.version + 1 });
};
const loadLatest = async (kind: Kind) => {
  await toasts.get(`conflict:${kind === 'flowcharts' ? 'flowchart' : kind}:f1`).action.onClick();
  await settle();
};

function setUp(kind: Kind) {
  toasts.clear();
  browser.clear();
  server.saves = [];
  server.duringSave = null;
  server.files = new Map([['f1', { id: 1, uid: 'f1', title: 'File', project_id: 3, version: 1, [kinds[kind].field]: 'first' }]]);
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key) });
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('indexedDB', browser);
  vi.stubGlobal('fetch', serve);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
}
const cleanUp = () => { vi.unstubAllGlobals(); vi.restoreAllMocks(); };

describe.each(Object.keys(kinds) as Kind[])('saves of %s say which version they are based on (BUG-185)', kind => {
  const saved = () => server.files.get('f1')[kinds[kind].field];

  beforeEach(() => setUp(kind));
  afterEach(cleanUp);

  it('refuses an edit of the old content after something else in the app read the newer file', async () => {
    const tab = editor(kind);
    await tab.open();
    teammateSaves(kind, 'teammate');
    await apiFetch(`/api/${kind}/f1`);
    await settle();
    await tab.type('mine');
    await tab.sync();
    expect(server.saves).toEqual([409]);
    expect(saved()).toBe('teammate');
  });

  it('refuses an edit of the old content after another tab or pane loaded the newer file', async () => {
    const [tab, other] = [editor(kind), editor(kind)];
    await tab.open();
    teammateSaves(kind, 'teammate');
    await other.open();
    await tab.type('mine');
    await tab.sync();
    expect(server.saves).toEqual([409]);
    expect(saved()).toBe('teammate');
  });

  it('refuses an edit of the content from before another tab saved', async () => {
    const [tab, other] = [editor(kind), editor(kind)];
    await tab.open();
    await other.open();
    await other.type('from the other tab');
    await other.sync();
    await tab.type('mine');
    await tab.sync();
    expect(server.saves).toEqual([200, 409]);
    expect(saved()).toBe('from the other tab');
  });

  it('refuses an old draft when the file was renamed here after a teammate saved', async () => {
    const tab = editor(kind);
    await tab.open();
    teammateSaves(kind, 'teammate');
    await tab.rename('New name');
    await tab.type('mine');
    await tab.sync();
    expect(server.saves).toEqual([409]);
    expect(saved()).toBe('teammate');
  });

  it('saves again in every pane once the latest version was loaded', async () => {
    const [page, pane] = [editor(kind), editor(kind)];
    await page.open();
    await pane.open();
    teammateSaves(kind, 'teammate');
    await pane.type('mine');
    await pane.sync();
    await page.sync();
    expect(server.saves).toEqual([409, 409]);
    await loadLatest(kind);
    await pane.open();
    expect(pane.shows()).toBe('teammate');
    await pane.type('teammate and mine');
    await pane.sync();
    expect(server.saves).toEqual([409, 409, 200]);
    expect(saved()).toBe('teammate and mine');
  });

  it('keeps accepting one editor\'s edits, also one made while the last is being sent', async () => {
    const tab = editor(kind);
    await tab.open();
    await tab.type('one');
    await tab.type('two');
    server.duringSave = async () => { server.duringSave = null; await tab.type('three'); };
    await tab.sync();
    await tab.sync();
    await tab.type('four');
    await tab.sync();
    expect(server.saves).toEqual([200, 200, 200]);
    expect(saved()).toBe('four');
  });

  it.each(['this editor', 'another editor'])('accepts an edit after %s renamed the file', async who => {
    const [tab, other] = [editor(kind), editor(kind)];
    await tab.open();
    await other.open();
    await (who === 'this editor' ? tab : other).rename('New name');
    await (who === 'this editor' ? tab : other).rename('Newer name');
    await tab.type('mine');
    await tab.sync();
    expect(server.saves).toEqual([200]);
    expect(saved()).toBe('mine');
  });

  it('accepts edits of two tabs that load each other\'s saves', async () => {
    const [tab, other] = [editor(kind), editor(kind)];
    await tab.open();
    await other.open();
    for (const round of [1, 2]) {
      await tab.type(`tab ${round}`);
      await tab.sync();
      await other.open();
      expect(other.shows()).toBe(`tab ${round}`);
      await other.type(`other ${round}`);
      await other.sync();
      await tab.open();
      expect(tab.shows()).toBe(`other ${round}`);
    }
    expect(server.saves).toEqual([200, 200, 200, 200]);
  });

  it('sends a draft kept from before a reload against the version it was made from', async () => {
    const before = editor(kind);
    await before.open();
    await before.type('offline work');
    const after = editor(kind);
    await after.open();
    expect(after.shows()).toBe('offline work');
    await after.type('offline work, continued');
    await after.sync();
    expect(server.saves).toEqual([200]);

    await after.type('offline again');
    teammateSaves(kind, 'teammate');
    const later = editor(kind);
    await later.open();
    await later.sync();
    expect(server.saves).toEqual([200, 409]);
    expect(saved()).toBe('teammate');
  });

  it('accepts the first edit of a new file that was never loaded', async () => {
    const tab = editor(kind);
    const created: any = await tab.render().create('New', 3);
    await settle();
    await tab.render().save({ ...created, [kinds[kind].field]: 'imported' });
    await tab.sync();
    expect(server.saves).toEqual([200]);
  });
});

// BUG-191: Load latest and Restore version replace the content, a refresh keeps an edit. Both decide what the next save is based on.
type Reloaded = { type: ReplaceableDocument['type']; use: (shown: ShownDocuments) => Pick<ReplaceableDocument, 'edits' | 'show'> };
const reloaded: Record<'notes' | 'flowcharts', Reloaded> = {
  notes: { type: DraftType.NOTES, use: shown => { const all = useNotes(false, shown); return { edits: all.noteEdits, show: all.showLatestNote }; } },
  flowcharts: { type: DraftType.FLOWCHART, use: shown => { const all = useFlowcharts(false, shown); return { edits: all.flowchartEdits, show: all.showLatestFlowchart }; } },
};

describe.each(['notes', 'flowcharts'] as const)('loading an open file of %s again (BUG-191)', kind => {
  const saved = () => server.files.get('f1')[kinds[kind].field];
  /** Load latest or Restore version in that tab. */
  const replace = async (tab: ReturnType<typeof editor>) => {
    const { type, use } = reloaded[kind];
    const file = { type, route: kind, uid: 'f1', cancelEdit: () => {}, ...tab.as(use) };
    hooks.slots = [];
    await useReplaceActiveDocument(file, async () => {}, () => {})();
    await settle();
  };

  beforeEach(() => setUp(kind));
  afterEach(cleanUp);

  it('accepts the next edit after Load latest, and refuses it again when someone else saves after that', async () => {
    const tab = editor(kind);
    await tab.open();
    teammateSaves(kind, 'teammate');
    await tab.type('mine');
    await tab.sync();
    await replace(tab);
    expect(tab.shows()).toBe('teammate');
    await tab.type('teammate and mine');
    await tab.sync();
    expect(server.saves).toEqual([409, 200]);
    teammateSaves(kind, 'teammate again');
    await tab.type('old');
    await tab.sync();
    expect(server.saves).toEqual([409, 200, 409]);
    expect(saved()).toBe('teammate again');
  });

  it('still refuses the edit when the latest version could not be loaded', async () => {
    const tab = editor(kind);
    await tab.open();
    teammateSaves(kind, 'teammate');
    await tab.type('mine');
    await tab.sync();
    vi.stubGlobal('fetch', async () => { throw new TypeError('offline'); });
    await replace(tab);
    vi.stubGlobal('fetch', serve);
    expect(tab.shows()).not.toBe('teammate');
    await tab.type('mine, continued');
    await tab.sync();
    expect(server.saves).toEqual([409]);
    expect(saved()).toBe('teammate');
  });

  it('accepts an edit made while the tab loads its own saved file again on return', async () => {
    const tab = editor(kind);
    await tab.open();
    await tab.type('one');
    await tab.sync();
    // As `useFocusSync` does before it loads the file.
    const { type, use } = reloaded[kind];
    await tab.shown.dropUploaded(type, 'f1', (await localPersistence.getDraft(type, 'f1'))!);
    const returning = tab.open();
    tab.as(use).edits.revision += 1;
    await tab.type('one, two');
    await returning;
    await tab.sync();
    expect(server.saves).toEqual([200, 200]);
    expect(saved()).toBe('one, two');
  });

  it('keeps a newer draft of this tab when the uploaded one is dropped', async () => {
    const tab = editor(kind);
    const { type } = reloaded[kind];
    await tab.open();
    await tab.type('one');
    await tab.sync();
    const uploaded = (await localPersistence.getDraft(type, 'f1'))!;
    await tab.type('one, two');
    await tab.shown.dropUploaded(type, 'f1', uploaded);
    await tab.sync();
    expect(server.saves).toEqual([200, 200]);
    expect(saved()).toBe('one, two');
  });
});

describe('strokes that a reload keeps on the canvas stay based on the version they were drawn on (BUG-184, BUG-185)', () => {
  beforeEach(() => setUp('drawings'));
  afterEach(cleanUp);

  /** A tab with a Drawing that can be drawn on without saving, as during the pause before the auto-save. */
  function canvas() {
    const tab = editor('drawings');
    const files = () => tab.render() as ReturnType<typeof tab.render> & ReturnType<typeof kinds.drawings.use>;
    return {
      ...tab,
      draw: (data: string) => files().setFiles(all => all.map(file => ({ ...file, data }))),
      reload: async (options?: { keepUnsaved?: boolean; isStale?: () => boolean }) => { await files().select('f1', { silent: true, ...options }); await settle(); },
      isSaved: () => files().isSaved('f1'),
    };
  }
  const saved = () => server.files.get('f1').data;

  it('refuses them when a teammate saved, also after another tab made this one look at the newer file', async () => {
    const tab = canvas();
    await tab.open();
    tab.draw('mine');
    teammateSaves('drawings', 'teammate');
    await tab.reload({ keepUnsaved: true });
    expect(tab.shows()).toBe('mine');
    await tab.type('mine');
    await tab.sync();
    expect(server.saves).toEqual([409]);
    expect(saved()).toBe('teammate');
  });

  it('accepts them when nobody else saved', async () => {
    const tab = canvas();
    await tab.open();
    tab.draw('mine');
    await tab.reload();
    expect(tab.shows()).toBe('mine');
    await tab.type('mine');
    await tab.sync();
    expect(server.saves).toEqual([200]);
    expect(saved()).toBe('mine');
  });

  it('accepts the next stroke when this tab\'s own save was uploaded while the file reloaded', async () => {
    const tab = canvas();
    await tab.open();
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const answer = await serve(url, init); // the server answers the reload before the upload arrives
      vi.stubGlobal('fetch', serve);
      await tab.type('one');
      await tab.sync();
      return answer;
    });
    await tab.reload();
    expect(tab.shows()).toBe('one');
    await tab.type('one, two');
    await tab.sync();
    expect(server.saves).toEqual([200, 200]);
    expect(saved()).toBe('one, two');
  });

  it('are untouched by an answer that is no longer wanted', async () => {
    const tab = canvas();
    await tab.open();
    tab.draw('mine');
    teammateSaves('drawings', 'teammate');
    await tab.reload({ isStale: () => true });
    expect([tab.shows(), tab.isSaved()]).toEqual(['mine', false]);
    await tab.type('mine');
    await tab.sync();
    expect(server.saves).toEqual([409]);
    expect(saved()).toBe('teammate');
  });

  it('give way to a version that really replaced the file, and the next stroke is based on that one', async () => {
    const tab = canvas();
    await tab.open();
    tab.draw('mine');
    teammateSaves('drawings', 'restored');
    await tab.reload();
    expect(tab.shows()).toBe('restored');
    await tab.type('restored, and mine');
    await tab.sync();
    expect(server.saves).toEqual([200]);
    expect(saved()).toBe('restored, and mine');
  });
});
