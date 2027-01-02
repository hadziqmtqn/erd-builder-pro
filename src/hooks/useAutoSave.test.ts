import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEffect } from 'react';
import { useAutoSave, type UseAutoSaveParams } from './useAutoSave';
import { flushWorkspaceEditors, PANE_FLUSH_CHILDREN } from '@/lib/file-panes';
import { createOpenFileEdits } from '@/lib/open-file-edits';

vi.mock('react', () => ({ useEffect: vi.fn(), useLayoutEffect: vi.fn(), useRef: (value: unknown) => ({ current: value }) }));

function params(view: string): UseAutoSaveParams {
  return {
    view, isLocalSavingRef: { current: true },
    activeDiagramId: 'erd', activeNoteUid: 'note', activeDrawingId: 'drawing', activeFlowchartId: 'flowchart',
    notes: [{ uid: 'note' }], drawings: [{ id: 'drawing' }], flowchartsRef: { current: [{ uid: 'flowchart' }] },
    nodes: [], edges: [], viewportRef: { current: {} }, lastSaveCallRef: { current: 0 },
    flowchartsSaveTimeoutRef: { current: null }, flowchartEdits: createOpenFileEdits(),
    saveDiagram: vi.fn().mockResolvedValue(undefined), isCanvasSaved: () => false, saveNote: vi.fn().mockResolvedValue(true),
    saveDrawing: vi.fn().mockResolvedValue(true), saveFlowchart: vi.fn().mockResolvedValue(true),
    setIsLocalSaving: vi.fn(), triggerDebouncedSync: vi.fn(), syncDrafts: vi.fn().mockResolvedValue(undefined),
  } as unknown as UseAutoSaveParams;
}

describe('SH-002 pending local save', () => {
  beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => {}));
  afterEach(() => vi.unstubAllGlobals());

  it.each([true, false])('COL-006 saves the active panels without writing the shell snapshot (shell dirty: %s)', async dirty => {
    const state = params('notes');
    state.isLocalSavingRef.current = dirty;
    const target = new EventTarget();
    vi.stubGlobal('window', target);
    const savePane = vi.fn().mockResolvedValue(undefined);
    target.addEventListener(PANE_FLUSH_CHILDREN, event => (event as CustomEvent).detail.push(savePane()));
    await flushWorkspaceEditors(useAutoSave(state).flushPendingSaves);
    expect(savePane).toHaveBeenCalledOnce();
    expect(state.saveNote).not.toHaveBeenCalled();
    expect(state.syncDrafts).not.toHaveBeenCalled();
  });

  it('COL-006 refuses navigation if an open panel cannot save', async () => {
    const state = params('notes');
    const target = new EventTarget();
    vi.stubGlobal('window', target);
    target.addEventListener(PANE_FLUSH_CHILDREN, event => (event as CustomEvent).detail.push(Promise.reject(new Error('Panel save failed'))));
    await expect(flushWorkspaceEditors(useAutoSave(state).flushPendingSaves)).rejects.toThrow('Panel save failed');
    expect(state.saveNote).not.toHaveBeenCalled();
  });

  it.each(['erd', 'notes', 'drawings', 'flowchart'])('preserves pending state when %s persistence fails', async view => {
    const state = params(view);
    for (const save of [state.saveDiagram, state.saveNote, state.saveDrawing, state.saveFlowchart]) vi.mocked(save).mockResolvedValue(false);
    await expect(useAutoSave(state).flushPendingSaves()).rejects.toThrow('Could not save');
    expect(state.setIsLocalSaving).not.toHaveBeenCalled();
    expect(state.syncDrafts).not.toHaveBeenCalled();
  });

  it('syncs only after persisting the pending note', async () => {
    const state = params('notes');
    await useAutoSave(state).flushPendingSaves();
    expect(state.saveNote).toHaveBeenCalledWith(state.notes[0]);
    expect(state.setIsLocalSaving).toHaveBeenCalledWith(false);
    expect(state.syncDrafts).toHaveBeenCalledOnce();
  });

  it('flushes a Drawing selected by its uid', async () => {
    const state = params('drawings');
    state.drawings = [{ id: 7, uid: 'drawing' }];
    await useAutoSave(state).flushPendingSaves();
    expect(state.saveDrawing).toHaveBeenCalledWith(state.drawings[0]);
    expect(state.setIsLocalSaving).not.toHaveBeenCalled(); // useDrawingChangeHandler does that when no stroke waits
    expect(state.syncDrafts).toHaveBeenCalledOnce();
  });
});

describe('BUG-184 hiding the tab with a waiting stroke', () => {
  afterEach(() => vi.unstubAllGlobals());

  async function hideTab(state: UseAutoSaveParams) {
    const page = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
    vi.stubGlobal('document', page);
    vi.mocked(useEffect).mockClear();
    useAutoSave(state);
    vi.mocked(useEffect).mock.calls[0][0]();
    page.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();
  }

  // A signed-in user's file has a numeric id and is open by its uid; a guest's file has the uid as its id.
  it.each([{ id: 7, uid: 'drawing' }, { id: 'drawing', uid: 'drawing' }])('saves and uploads the Drawing %o', async drawing => {
    const state = params('drawings');
    state.drawings = [drawing];
    await hideTab(state);
    expect(state.saveDrawing).toHaveBeenCalledWith(drawing);
    expect(state.setIsLocalSaving).not.toHaveBeenCalled(); // useDrawingChangeHandler does that when no stroke waits
    expect(state.triggerDebouncedSync).toHaveBeenCalledOnce();
  });

  it('keeps warning about unsaved strokes when that save fails', async () => {
    const state = params('drawings');
    vi.mocked(state.saveDrawing).mockResolvedValue(false);
    await hideTab(state);
    expect(state.saveDrawing).toHaveBeenCalledOnce();
    expect(state.setIsLocalSaving).not.toHaveBeenCalled();
  });
});
