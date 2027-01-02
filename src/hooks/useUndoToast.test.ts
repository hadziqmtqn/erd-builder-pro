import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => ({ success: vi.fn(), dismiss: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import { run, step, text } from '@/lib/testing-react';
import { useUndoRedo } from './useUndoRedo';
import { deletedToo, useUndoToast } from './useUndoToast';

const undo = vi.fn();
const canvas = () => run(() => {
  const undoToast = useUndoToast();
  undoToast.undoRef.current = undo;
  return { ...undoToast, history: useUndoRedo(undoToast.forget) };
});
beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());

describe('ERD-014.2 a deletion that Undo takes back', () => {
  it('says what is gone, and Undo takes back the last edit', async () => {
    const { result } = await canvas();
    result.current.tell('users', 'deleted', deletedToo(2, 'relationship'));
    const [title, options] = toast.success.mock.calls[0];
    expect(text(title)).toBe('users deleted');
    expect(options).toMatchObject({ description: '2 relationships deleted too', duration: 8000, action: { label: 'Undo' } });
    options.action.onClick();
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it.each(['takeSnapshot', 'undo', 'redo', 'clearHistory'] as const)('goes away with the next %s, because Undo would take back something else', async change => {
    const { result } = await canvas();
    await step(() => { result.current.history.takeSnapshot([], []); result.current.history.takeSnapshot([], []); });
    if (change === 'redo') await step(() => { result.current.history.undo([], []); });
    result.current.tell('users', 'deleted');
    expect(toast.dismiss).not.toHaveBeenCalled();
    await step(() => { result.current.history[change]([], []); });
    expect(toast.dismiss).toHaveBeenCalledExactlyOnceWith(toast.success.mock.calls[0][1].id);
  });

  it('leaves the message of the other pane alone, and goes away with its own canvas', async () => {
    const [left, right] = [await canvas(), await canvas()];
    left.result.current.tell('users', 'deleted');
    right.result.current.tell('orders', 'deleted');
    const [leftId, rightId] = toast.success.mock.calls.map(([, options]) => options.id);
    expect(leftId).not.toBe(rightId);
    await right.unmount();
    expect(toast.dismiss).toHaveBeenCalledExactlyOnceWith(rightId);
  });

  it('counts what was deleted with it', () => {
    expect([deletedToo(0, 'connector'), deletedToo(1, 'connector'), deletedToo(3, 'connector')]).toEqual([undefined, '1 connector deleted too', '3 connectors deleted too']);
  });
});
