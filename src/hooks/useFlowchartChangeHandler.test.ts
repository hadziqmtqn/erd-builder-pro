import { afterEach, expect, it, vi } from 'vitest';

vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useRef: (current: unknown) => ({ current }),
  useCallback: (callback: unknown) => callback,
}));

import { createOpenFileEdits } from '../lib/open-file-edits';
import { useFlowchartChangeHandler } from './useFlowchartChangeHandler';

afterEach(() => vi.useRealTimers());

it('saves an empty canvas through the existing debounce and sync path', async () => {
  vi.useFakeTimers();
  const flowcharts = { current: [{ id: 1, uid: 'flow', title: 'Keep this file', data: '{"nodes":[{"id":"a"}],"edges":[]}' }] };
  const saveFlowchart = vi.fn().mockResolvedValue(undefined);
  const sync = vi.fn();
  const broadcast = vi.fn();
  const handler = useFlowchartChangeHandler({
    activeFlowchartId: 'flow', isIncomingSyncRef: { current: false }, flowchartsRef: flowcharts,
    lastLoadedFlowchartIdRef: { current: 'flow' }, lastSaveCallRef: { current: 0 },
    setIsLocalSaving: vi.fn(), saveFlowchart,
    setFlowcharts: update => { flowcharts.current = typeof update === 'function' ? update(flowcharts.current) : update; },
    broadcastMessage: broadcast, triggerDebouncedSync: sync,
    isFlowchartItemLoading: false, edits: createOpenFileEdits(),
  });
  handler.handleFlowchartChange([], []);
  await vi.advanceTimersByTimeAsync(1500);
  expect(saveFlowchart).toHaveBeenCalledWith(expect.objectContaining({ uid: 'flow', title: 'Keep this file', data: '{"nodes":[],"edges":[]}' }));
  expect(sync).toHaveBeenCalledOnce();
  expect(broadcast).toHaveBeenCalledOnce();
});

it('does not save the stored data again when a file is opened', async () => {
  vi.useFakeTimers();
  const flowcharts = { current: [{ id: 1, uid: 'flow', title: 'Opened', data: '{"nodes":[],"edges":[]}' }] };
  const saveFlowchart = vi.fn().mockResolvedValue(undefined);
  const handler = useFlowchartChangeHandler({
    activeFlowchartId: 'flow', isIncomingSyncRef: { current: false }, flowchartsRef: flowcharts,
    lastLoadedFlowchartIdRef: { current: 'flow' }, lastSaveCallRef: { current: 0 },
    setIsLocalSaving: vi.fn(), saveFlowchart, setFlowcharts: vi.fn(),
    broadcastMessage: vi.fn(), triggerDebouncedSync: vi.fn(),
    isFlowchartItemLoading: false, edits: createOpenFileEdits(),
  });
  handler.handleFlowchartChange([], []);
  await vi.advanceTimersByTimeAsync(1500);
  expect(saveFlowchart).not.toHaveBeenCalled();
});

it('writes the local draft at once so a reload before the upload keeps the last edit (BUG-047)', async () => {
  vi.useFakeTimers();
  const full = '{"nodes":[{"id":"a"}],"edges":[]}';
  const flowcharts = { current: [{ id: 1, uid: 'flow', title: 'Clear, Undo, Redo', data: full }] };
  const saveFlowchart = vi.fn().mockResolvedValue(true);
  const sync = vi.fn();
  const handler = useFlowchartChangeHandler({
    activeFlowchartId: 'flow', isIncomingSyncRef: { current: false }, flowchartsRef: flowcharts,
    lastLoadedFlowchartIdRef: { current: 'flow' }, lastSaveCallRef: { current: 0 },
    setIsLocalSaving: vi.fn(), saveFlowchart,
    setFlowcharts: update => { flowcharts.current = typeof update === 'function' ? update(flowcharts.current) : update; },
    broadcastMessage: vi.fn(), triggerDebouncedSync: sync,
    isFlowchartItemLoading: false, edits: createOpenFileEdits(),
  });
  handler.handleFlowchartChange([], []);
  handler.handleFlowchartChange([{ id: 'a' }], []);
  handler.handleFlowchartChange([], []);
  expect(saveFlowchart).toHaveBeenCalledTimes(3);
  expect(saveFlowchart).toHaveBeenLastCalledWith(expect.objectContaining({ uid: 'flow', data: '{"nodes":[],"edges":[]}' }));
  expect(sync).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1500);
  expect(saveFlowchart).toHaveBeenLastCalledWith(expect.objectContaining({ uid: 'flow', data: '{"nodes":[],"edges":[]}' }));
  expect(sync).toHaveBeenCalledOnce();
});

function setupReload(overrides: Record<string, unknown> = {}) {
  vi.useFakeTimers();
  const edits = createOpenFileEdits();
  const flowcharts = { current: [{ id: 1, uid: 'flow', title: 'Checkout', data: '{"nodes":[{"id":"a"}],"edges":[]}' }] };
  const saveFlowchart = vi.fn().mockResolvedValue(true);
  const setIsLocalSaving = vi.fn();
  const sync = vi.fn();
  const handler = useFlowchartChangeHandler({
    activeFlowchartId: 'flow', isIncomingSyncRef: { current: false }, flowchartsRef: flowcharts,
    lastLoadedFlowchartIdRef: { current: 'flow' }, lastSaveCallRef: { current: 0 }, setIsLocalSaving, saveFlowchart,
    setFlowcharts: (update: any) => { flowcharts.current = typeof update === 'function' ? update(flowcharts.current) : update; },
    broadcastMessage: vi.fn(), triggerDebouncedSync: sync, isFlowchartItemLoading: false, edits, ...overrides,
  } as any);
  return { edits, saveFlowchart, setIsLocalSaving, sync, handler };
}
const edited = '{"nodes":[{"id":"b"}],"edges":[]}';

it('saves an edit made while the open flowchart is refreshed, and lets the tab close again (BUG-191)', async () => {
  const { handler, saveFlowchart, setIsLocalSaving, sync, edits } = setupReload({ isRefreshing: true });
  handler.handleFlowchartChange([{ id: 'b' }], []);
  expect(edits.revision).toBe(1);
  await vi.advanceTimersByTimeAsync(1500);
  expect(saveFlowchart).toHaveBeenLastCalledWith(expect.objectContaining({ uid: 'flow', data: edited }));
  expect(sync).toHaveBeenCalledOnce();
  expect(setIsLocalSaving).toHaveBeenLastCalledWith(false);
});

it('holds an edit while Load latest replaces the flowchart and drops it when the new version is shown (BUG-191)', async () => {
  const { handler, saveFlowchart, setIsLocalSaving, edits } = setupReload();
  edits.replacing = 'flow';
  handler.handleFlowchartChange([{ id: 'b' }], []);
  await vi.advanceTimersByTimeAsync(5000);
  expect(saveFlowchart).not.toHaveBeenCalled();
  handler.cancelPendingFlowchartSave('flow');
  edits.replacing = null;
  await vi.advanceTimersByTimeAsync(5000);
  expect(saveFlowchart).not.toHaveBeenCalled();
  expect(setIsLocalSaving).toHaveBeenLastCalledWith(false);
});

it('saves a held edit when the latest version could not be loaded (BUG-191)', async () => {
  const { handler, saveFlowchart, sync, edits } = setupReload();
  edits.replacing = 'flow';
  handler.handleFlowchartChange([{ id: 'b' }], []);
  await vi.advanceTimersByTimeAsync(3000);
  edits.replacing = null;
  await vi.advanceTimersByTimeAsync(100);
  expect(saveFlowchart).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ data: edited }));
  expect(sync).toHaveBeenCalledOnce();
});

it('never saves the empty canvas of a flowchart that is still opening (BUG-191)', async () => {
  const { handler, saveFlowchart, setIsLocalSaving } = setupReload({ isFlowchartItemLoading: true });
  handler.handleFlowchartChange([], []);
  await vi.advanceTimersByTimeAsync(5000);
  expect(saveFlowchart).not.toHaveBeenCalled();
  expect(setIsLocalSaving).toHaveBeenLastCalledWith(false);
});

it('does not take the empty canvas of a flowchart that is still loading as its content (BUG-204)', async () => {
  const flowcharts = { current: [{ id: 1, uid: 'flow', title: 'Checkout', data: undefined }] };
  const setFlowcharts = vi.fn();
  const { edits, saveFlowchart, setIsLocalSaving, sync, handler } = setupReload({ flowchartsRef: flowcharts, setFlowcharts, isFlowchartItemLoading: true });
  handler.handleFlowchartChange([], []);
  await vi.advanceTimersByTimeAsync(1500);
  expect(edits.revision).toBe(0);
  for (const nothing of [setFlowcharts, saveFlowchart, setIsLocalSaving, sync]) expect(nothing).not.toHaveBeenCalled();
});
