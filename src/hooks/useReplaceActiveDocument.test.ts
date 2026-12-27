import { beforeEach, describe, expect, it, vi } from 'vitest';

const effects = vi.hoisted(() => [] as (() => void | (() => void))[]);
vi.mock('react', () => ({
  useCallback: (fn: unknown) => fn,
  useEffect: (effect: () => void) => { effects.push(effect); },
  useRef: (current: unknown) => ({ current }),
  useState: (value: unknown) => [value, vi.fn()],
}));
const drafts = vi.hoisted(() => new Map<string, string>());
vi.mock('../lib/localPersistence', () => ({ localPersistence: {
  getDraft: async (type: string, id: string) => drafts.has(`${type}:${id}`) ? { data: drafts.get(`${type}:${id}`) } : undefined,
  saveDraft: async (type: string, id: string, data: string) => { drafts.set(`${type}:${id}`, data); },
  deleteDraft: async (type: string, id: string) => { drafts.delete(`${type}:${id}`); },
  hasPendingSync: async () => true,
} }));
const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError } }));

import { DraftType } from '../types';
import { createOpenFileEdits } from '../lib/open-file-edits';
import { serializePaneSync } from '../lib/pane-sync';
import { useLoadLatestRequests, useReplaceActiveDocument, type ReplaceableDocument } from './useReplaceActiveDocument';
import { offerLatestVersion } from './useSyncService';

const latest = { id: 1, uid: 'file', content: 'theirs', version: 6 };
let respond: () => Promise<Response>;

beforeEach(() => {
  effects.length = 0;
  drafts.clear();
  drafts.set('notes:file', 'mine');
  toastError.mockReset();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, value); } });
  vi.stubGlobal('window', new EventTarget());
  respond = async () => Response.json(latest);
  vi.stubGlobal('fetch', vi.fn(() => respond()));
});

function setup() {
  const steps: string[] = [];
  const file: ReplaceableDocument = {
    type: DraftType.NOTES, route: 'notes', uid: 'file', edits: createOpenFileEdits(),
    cancelEdit: vi.fn(() => { steps.push('cancel edit'); }), show: vi.fn(() => { steps.push('show'); }),
  };
  const refresh = vi.fn(async () => {});
  const setIsRefreshing = vi.fn();
  return { steps, file, refresh, setIsRefreshing, replace: useReplaceActiveDocument(file, refresh, setIsRefreshing) };
}

describe('replacing the open file with the version of the server (BUG-191)', () => {
  it('drops the waiting edit and the draft, then shows the loaded version', async () => {
    const { steps, file, replace, setIsRefreshing } = setup();
    const running = replace();
    expect(file.edits.replacing).toBe('file');
    await running;
    expect(steps).toEqual(['cancel edit', 'show']);
    expect(file.show).toHaveBeenCalledWith(latest);
    expect(file.cancelEdit).toHaveBeenCalledWith('file');
    expect([...drafts]).toEqual([['notes:file:recovery', 'mine']]);
    expect(file.edits.replacing).toBeNull();
    expect(setIsRefreshing.mock.calls).toEqual([[true], [false]]);
    expect(toastError).not.toHaveBeenCalled();
  });

  it.each([
    ['the server cannot be reached', async () => { throw new TypeError('offline'); }],
    ['the server refuses', async () => new Response('{}', { status: 500 })],
    ['the file is in the Trash', async () => Response.json({ ...latest, is_deleted: true })],
  ])('keeps the edit and its draft, and says so, when %s', async (_case, answer) => {
    const { file, replace } = setup();
    respond = answer;
    await replace();
    expect(file.show).not.toHaveBeenCalled();
    expect(file.cancelEdit).not.toHaveBeenCalled();
    expect([...drafts]).toEqual([['notes:file', 'mine']]);
    expect(file.edits.replacing).toBeNull();
    expect(toastError).toHaveBeenCalledExactlyOnceWith('Could not load the latest version', expect.objectContaining({
      description: 'Your edits are still here and nothing was overwritten.', action: expect.objectContaining({ label: 'Try again' }),
    }));
  });

  it('waits for a draft that is being written, so it cannot come back afterwards', async () => {
    const { file, replace } = setup();
    let written = () => {};
    file.edits.writing = new Promise<void>(resolve => { written = () => { drafts.set('notes:file', 'mine, later'); resolve(); }; });
    const running = replace();
    await new Promise(resolve => setTimeout(resolve, 5));
    expect(file.show).not.toHaveBeenCalled();
    written();
    await running;
    expect([...drafts]).toEqual([['notes:file:recovery', 'mine, later']]);
  });

  it('waits for a running upload, which would otherwise send the old draft as based on the new version', async () => {
    const { file, replace } = setup();
    let uploaded = () => {};
    void serializePaneSync(() => new Promise<void>(resolve => { uploaded = resolve; }));
    const running = replace();
    await new Promise(resolve => setTimeout(resolve, 5));
    expect(file.show).not.toHaveBeenCalled();
    uploaded();
    await running;
    expect(file.show).toHaveBeenCalledOnce();
  });

  it('refreshes as before when the open file is neither a Note nor a Flowchart', async () => {
    const refresh = vi.fn(async () => {});
    await useReplaceActiveDocument(null, refresh, vi.fn())();
    expect(refresh).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('Load latest (BUG-191)', () => {
  const clickLoadLatest = async (id: string) => {
    offerLatestVersion(DraftType.NOTES, id, { title: 'Changed', description: '' });
    await toastError.mock.calls[0][1].action.onClick();
  };

  it('is answered by the editor that shows the file, which keeps the draft until the version has arrived', async () => {
    const replace = vi.fn(async () => {});
    const resolved = vi.fn();
    window.addEventListener('document-conflict-resolved', resolved);
    useLoadLatestRequests(DraftType.NOTES, { id: 1, uid: 'file' }, replace);
    effects.forEach(effect => effect());
    await clickLoadLatest('file');
    expect(replace).toHaveBeenCalledOnce();
    expect(resolved).not.toHaveBeenCalled();
    expect([...drafts]).toEqual([['notes:file', 'mine']]);
  });

  it('sets the draft aside and lets the page reload when no editor shows the file', async () => {
    const replace = vi.fn(async () => {});
    const resolved = vi.fn();
    window.addEventListener('document-conflict-resolved', resolved);
    useLoadLatestRequests(DraftType.NOTES, { id: 2, uid: 'other' }, replace);
    useLoadLatestRequests(DraftType.FLOWCHART, { id: 1, uid: 'file' }, replace);
    effects.forEach(effect => effect());
    await clickLoadLatest('file');
    expect(replace).not.toHaveBeenCalled();
    expect(resolved).toHaveBeenCalledOnce();
    expect([...drafts]).toEqual([['notes:file:recovery', 'mine']]);
  });

  it('is asked again from "Try again", also after the user has opened another file', async () => {
    const { replace } = setup();
    respond = async () => new Response('{}', { status: 500 });
    await replace();
    const tryAgain = toastError.mock.calls[0][1].action.onClick;
    const resolved = vi.fn();
    window.addEventListener('document-conflict-resolved', resolved);

    await tryAgain();
    expect(resolved).toHaveBeenCalledOnce();
    expect([...drafts]).toEqual([['notes:file:recovery', 'mine']]);

    drafts.clear();
    drafts.set('notes:file', 'mine');
    const replaceAgain = vi.fn(async () => {});
    useLoadLatestRequests(DraftType.NOTES, { id: 1, uid: 'file' }, replaceAgain);
    effects.forEach(effect => effect());
    await tryAgain();
    expect(replaceAgain).toHaveBeenCalledOnce();
    expect(resolved).toHaveBeenCalledOnce();
    expect([...drafts]).toEqual([['notes:file', 'mine']]);
  });
});
