import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ fetch: vi.fn(), guest: vi.fn(), error: vi.fn() }));
vi.mock('./api', () => ({ apiFetch: api.fetch }));
vi.mock('./guest-files', () => ({ listGuestFiles: api.guest }));
vi.mock('./notify', () => ({ named: (name: string, rest: string) => `${name} ${rest}`, notify: { error: api.error, success: vi.fn(), info: vi.fn() } }));

import { forgetKnownFiles, rememberFiles } from './known-files';
import type { ListedFile } from './listed-file';
import { followPinnedFiles, setPinned, usePinnedFiles } from './pinned-files';
import { run, step } from './testing-react';
import { markTrashed } from './trashed-files';

const file = (uid: string): ListedFile => ({ type: 'notes', uid, title: `Note ${uid}`, projectId: '1', projectName: 'Shop' });
const row = (uid: string) => ({ type: 'notes', id: uid.charCodeAt(0), uid, title: `Note ${uid}`, user_id: 'ana', project_id: 1, project_name: 'Shop' });
const ana = { userId: 'ana', workspace: 'team-1', isGuest: false };

/** The server, as a list of uids in the order in which they were pinned. */
let stored: string[];
let isDown: boolean;
let unmount: () => Promise<void>;
const asked = () => api.fetch.mock.calls.filter(([, init]) => init?.method).map(([url, init]) => `${init.method} ${url}`);

beforeEach(() => {
  stored = ['a', 'b'];
  isDown = false;
  api.fetch.mockReset().mockImplementation(async (url: string, init?: { method?: string }) => {
    if (!init?.method) return new Response(JSON.stringify({ data: stored.map(row) }));
    if (isDown) return new Response('{}', { status: 500 });
    const uid = url.split('/').at(-1)!;
    stored = [...stored.filter(item => item !== uid), ...(init.method === 'PUT' ? [uid] : [])];
    return new Response('{}');
  });
  api.guest.mockReset();
  api.error.mockReset();
});
afterEach(async () => {
  await unmount();
  followPinnedFiles(null);
  forgetKnownFiles();
  vi.unstubAllGlobals();
});

async function open(scope = ana) {
  const view = await run(usePinnedFiles);
  unmount = view.unmount;
  await step(() => followPinnedFiles(scope));
  return { ...view, uids: () => view.result.current?.map(pin => pin.uid) ?? null };
}

describe('pinned files (ERD-014.5)', () => {
  it('shows a new pin at once, last in the list, and stores it', async () => {
    const { uids } = await open();
    expect(uids()).toEqual(['a', 'b']);
    let isStored: Promise<boolean>;
    await step(() => { isStored = setPinned(file('c'), true); });
    expect(uids()).toEqual(['a', 'b', 'c']);
    expect(await isStored!).toBe(true);
    expect(asked()).toEqual(['PUT /api/pins/notes/c']);
    expect(stored).toEqual(['a', 'b', 'c']);
  });

  it('sends quick clicks one after the other, so the last one wins', async () => {
    const { uids } = await open();
    await step(() => Promise.all([setPinned(file('c'), true), setPinned(file('c'), false), setPinned(file('c'), true)]));
    expect(asked()).toEqual(['PUT /api/pins/notes/c', 'DELETE /api/pins/notes/c', 'PUT /api/pins/notes/c']);
    expect(uids()).toEqual(['a', 'b', 'c']);
  });

  it('puts a pin that could not be removed back in its place, with a way to try again', async () => {
    const { uids } = await open();
    isDown = true;
    await step(() => setPinned(file('a'), false));
    expect(uids()).toEqual(['a', 'b']);
    expect(api.error).toHaveBeenCalledWith('Note a was not unpinned', expect.objectContaining({ action: expect.objectContaining({ label: 'Try again' }) }));
    isDown = false;
    await step(() => api.error.mock.calls[0][1].action.onClick());
    expect(uids()).toEqual(['b']);
  });

  it('does not put a pin that failed into the list of the workspace that is open by then', async () => {
    const { uids } = await open();
    isDown = true;
    const answer = setPinned(file('a'), false);
    stored = ['z'];
    await step(() => followPinnedFiles({ ...ana, workspace: 'team-2' }));
    await step(() => answer);
    expect(uids()).toEqual(['z']);
    expect(api.error).not.toHaveBeenCalled();
  });

  it('leaves out a file that has just gone to the Trash, and shows its newest name', async () => {
    const { result, uids } = await open();
    await step(() => markTrashed('notes:a', true));
    expect(uids()).toEqual(['b']);
    await step(() => markTrashed('notes:a', false));
    await step(() => rememberFiles('notes', [{ uid: 'b', title: 'New name' }]));
    expect(result.current?.map(pin => pin.title)).toEqual(['Note a', 'New name']);
  });

  it('keeps the pins of a Guest in this browser and never asks the server', async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
    api.guest.mockImplementation(async (keys: string[]) => keys.map(key => ({ type: 'notes', id: key.slice(6), uid: key.slice(6), name: `Note ${key.slice(6)}`, project: null })));
    const { uids } = await open({ userId: 'guest', workspace: 'personal', isGuest: true });
    await step(() => setPinned(file('g'), true));
    expect(uids()).toEqual(['g']);
    expect(storage.get('pinned-files')).toBe('["notes:g"]');
    expect(api.fetch).not.toHaveBeenCalled();
  });
});
