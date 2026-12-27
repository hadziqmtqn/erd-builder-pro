import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useRef: (current: unknown) => ({ current }),
  useCallback: (callback: unknown) => callback,
}));
vi.mock('../utils/titleCache', () => ({ saveContentCache: vi.fn() }));

import { createOpenFileEdits } from '../lib/open-file-edits';
import { useNoteChangeHandler } from './useNoteChangeHandler';

function setup(overrides: Record<string, unknown> = {}) {
  const edits = createOpenFileEdits();
  const notes = { current: [{ id: 1, uid: 'n1', title: 'Plan', content: '<p>Old</p>' }, { id: 2, uid: 'n2', title: 'Other', content: '<p>Other</p>' }] };
  const saveNote = vi.fn(async () => true);
  const syncDrafts = vi.fn(async () => {});
  const params = {
    activeNoteUid: 'n1', isIncomingSyncRef: { current: false }, notesRef: notes, lastLoadedNoteIdRef: { current: 'n1' },
    lastSaveCallRef: { current: 0 }, bumpContentVersion: vi.fn(() => 1), saveNote,
    setNotes: (update: any) => { notes.current = typeof update === 'function' ? update(notes.current) : update; },
    broadcastMessage: vi.fn(), syncDrafts, isNoteItemLoading: false, edits, ...overrides,
  };
  return { edits, notes, saveNote, syncDrafts, handler: useNoteChangeHandler(params as any) };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('saves and uploads an edit made while the open note is refreshed (BUG-191)', async () => {
  const { handler, saveNote, syncDrafts, edits } = setup({ isRefreshing: true });
  handler.handleNoteChange('<p>New</p>');
  expect(edits.waiting).toBe('n1');
  await vi.advanceTimersByTimeAsync(1000);
  expect(saveNote).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ uid: 'n1', content: '<p>New</p>' }));
  expect(syncDrafts).toHaveBeenCalledOnce();
  expect(edits.waiting).toBeNull();
});

it('holds an edit while Load latest replaces the note and drops it when the new version is shown (BUG-191)', async () => {
  const { handler, saveNote, edits } = setup();
  handler.handleNoteChange('<p>Old edit</p>');
  await vi.advanceTimersByTimeAsync(300);
  edits.replacing = 'n1';
  await vi.advanceTimersByTimeAsync(5000);
  expect(saveNote).not.toHaveBeenCalled();
  handler.cancelPendingNoteSaves('n1');
  edits.replacing = null;
  await vi.advanceTimersByTimeAsync(5000);
  expect(saveNote).not.toHaveBeenCalled();
  expect(edits.waiting).toBeNull();
});

it('saves and uploads a held edit when the latest version could not be loaded (BUG-191)', async () => {
  const { handler, saveNote, syncDrafts, edits } = setup();
  edits.replacing = 'n1';
  handler.handleNoteChange('<p>Kept</p>');
  await vi.advanceTimersByTimeAsync(3000);
  syncDrafts.mockClear();
  edits.replacing = null;
  await vi.advanceTimersByTimeAsync(1000);
  expect(saveNote).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ content: '<p>Kept</p>' }));
  expect(syncDrafts).toHaveBeenCalledOnce();
});

it('keeps the waiting edit of another note when one note is replaced (BUG-191)', async () => {
  const { handler, saveNote } = setup();
  handler.handleNoteChange('<p>Mine</p>');
  handler.cancelPendingNoteSaves('n2');
  await vi.advanceTimersByTimeAsync(400);
  expect(saveNote).toHaveBeenCalledOnce();
});

it('reports a draft write that is still running, so Load latest can wait for it (BUG-191)', async () => {
  let finish = (_saved: boolean) => {};
  const { handler, notes, edits } = setup({ saveNote: vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; })) });
  handler.handleNoteChange('<p>Slow</p>');
  await vi.advanceTimersByTimeAsync(400);
  let done = false;
  void edits.writing.then(() => { done = true; });
  await vi.advanceTimersByTimeAsync(0);
  expect(done).toBe(false);
  expect(edits.waiting).toBe('n1');
  finish(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(done).toBe(true);
  expect(notes.current[0].content).toBe('<p>Slow</p>');
});

it('still saves nothing while a note is being opened', async () => {
  const { handler, saveNote, edits } = setup({ isNoteItemLoading: true });
  handler.handleNoteChange('<p>Early</p>');
  await vi.advanceTimersByTimeAsync(1000);
  expect(saveNote).not.toHaveBeenCalled();
  expect(edits.waiting).toBeNull();
});
