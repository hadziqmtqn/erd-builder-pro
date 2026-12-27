import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useRef: (current: unknown) => ({ current }),
  useCallback: (callback: unknown) => callback,
  useEffect: () => {},
  useLayoutEffect: () => {},
}));
vi.mock('../utils/titleCache', () => ({ saveContentCache: vi.fn() }));

import { createOpenFileEdits } from '../lib/open-file-edits';
import { useAutoSave, type UseAutoSaveParams } from './useAutoSave';
import { useFlowchartChangeHandler } from './useFlowchartChangeHandler';
import { useNoteChangeHandler } from './useNoteChangeHandler';

const edited = '{"nodes":[{"id":"b"}],"edges":[]}';

/** The auto-save with the real change handlers of an open Note and Flowchart. `flush` is what leaving a file does. */
function openWorkspace() {
  const flowcharts = { current: [{ id: 1, uid: 'flow', title: 'Checkout', data: '{"nodes":[{"id":"a"}],"edges":[]}' }] };
  const notes = { current: [{ id: 2, uid: 'note', title: 'Plan', content: 'old' }] };
  const update = (list: { current: any[] }) => (next: any) => { list.current = typeof next === 'function' ? next(list.current) : next; };
  const isLocalSavingRef = { current: false };
  const shared = {
    isIncomingSyncRef: { current: false }, lastSaveCallRef: { current: 0 }, broadcastMessage: vi.fn(), triggerDebouncedSync: vi.fn(),
    syncDrafts: vi.fn(async () => {}), setIsLocalSaving: (isSaving: boolean) => { isLocalSavingRef.current = isSaving; },
    saveFlowchart: vi.fn(async (_file: any) => true), saveNote: vi.fn(async (_file: any) => true),
  };
  const flowchartEdits = createOpenFileEdits();
  const noteEdits = createOpenFileEdits();
  const flowchart = useFlowchartChangeHandler({
    ...shared, activeFlowchartId: 'flow', flowchartsRef: flowcharts, lastLoadedFlowchartIdRef: { current: 'flow' },
    setFlowcharts: update(flowcharts), isFlowchartItemLoading: false, edits: flowchartEdits,
  });
  const note = useNoteChangeHandler({
    ...shared, activeNoteUid: 'note', notesRef: notes, lastLoadedNoteIdRef: { current: 'note' }, bumpContentVersion: () => 1,
    setNotes: update(notes), isNoteItemLoading: false, edits: noteEdits,
  });
  return {
    ...shared, flowcharts, isLocalSavingRef, flowchartEdits, noteEdits,
    editFlowchart: (id = 'b') => flowchart.handleFlowchartChange([{ id }], []),
    editNote: note.handleNoteChange,
    flush: (view: string) => useAutoSave({
      ...shared, view, isLocalSavingRef, activeNoteUid: 'note', activeFlowchartId: 'flow', notes: notes.current, flowcharts: flowcharts.current,
      drawings: [], nodes: [], edges: [], viewportRef: { current: {} },
      flowchartsSaveTimeoutRef: flowchart.flowchartsSaveTimeoutRef, flowchartEdits,
    } as unknown as UseAutoSaveParams).flushPendingSaves(),
  };
}

describe('leaving a file with an edit that waits (BUG-191)', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  // The route changes before the file is left when the user presses Back, so the flush then runs for the next page.
  it.each(['flowchart', 'notes', 'erd'])('saves the Flowchart edit once more, after which it no longer waits (page: %s)', async view => {
    const page = openWorkspace();
    page.editFlowchart();
    expect(page.flowchartEdits.waiting).toBe('flow');
    page.saveFlowchart.mockClear();
    await page.flush(view);
    expect(page.saveFlowchart).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ uid: 'flow', data: edited }));
    expect(page.syncDrafts).toHaveBeenCalledOnce();
    expect(page.flowchartEdits.waiting).toBeNull();
    expect(page.isLocalSavingRef.current).toBe(false);
  });

  it.each(['flowchart', 'notes'])('keeps the Flowchart edit waiting when it could not be saved (page: %s)', async view => {
    const page = openWorkspace();
    page.editFlowchart();
    page.saveFlowchart.mockResolvedValue(false);
    await expect(page.flush(view)).rejects.toThrow('Could not save the flowchart.');
    expect(page.flowchartEdits.waiting).toBe('flow');
    expect(page.isLocalSavingRef.current).toBe(true);
  });

  it('keeps a Flowchart edit waiting that was made during that save, and saves it too', async () => {
    const page = openWorkspace();
    page.editFlowchart();
    let written = (_saved: boolean) => {};
    page.saveFlowchart.mockImplementationOnce(() => new Promise(resolve => { written = resolve; }));
    const leaving = page.flush('flowchart');
    page.editFlowchart('c');
    written(true);
    await leaving;
    expect(page.flowchartEdits.waiting).toBe('flow');
    await vi.advanceTimersByTimeAsync(1500);
    expect(page.saveFlowchart).toHaveBeenLastCalledWith(expect.objectContaining({ data: '{"nodes":[{"id":"c"}],"edges":[]}' }));
    expect(page.flowchartEdits.waiting).toBeNull();
  });

  it('does not hold up the next page for a Flowchart that is gone', async () => {
    const page = openWorkspace();
    page.editFlowchart();
    page.flowcharts.current = [];
    page.saveFlowchart.mockClear();
    await page.flush('notes');
    expect(page.saveFlowchart).not.toHaveBeenCalled();
    expect(page.flowchartEdits.waiting).toBeNull();
  });

  it('leaves a Note edit to its own timer, the only one that has the new text', async () => {
    const page = openWorkspace();
    page.editNote('new');
    page.isLocalSavingRef.current = true; // Something else in the workspace is saving; a Note does not set this.
    await page.flush('notes');
    expect(page.noteEdits.waiting).toBe('note');
    await vi.advanceTimersByTimeAsync(400);
    expect(page.saveNote).toHaveBeenLastCalledWith(expect.objectContaining({ uid: 'note', content: 'new' }));
    expect(page.noteEdits.waiting).toBeNull();
  });

  it('keeps a Note edit waiting when the browser could not store it, so a refresh does not replace it', async () => {
    const page = openWorkspace();
    page.saveNote.mockResolvedValue(false);
    page.editNote('new');
    await vi.advanceTimersByTimeAsync(1500);
    expect(page.noteEdits.waiting).toBe('note');
  });
});
