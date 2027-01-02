import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DraftType } from '../types';

const toast = vi.hoisted(() => ({ error: vi.fn(), dismiss: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const { FailedSaves, UnsavedChangesError, newestFile, savedBeforeLeaving } = await import('./failed-saves');

const deferred = () => {
  let resolve!: (isSaved: boolean) => void;
  return { promise: new Promise<boolean>(done => { resolve = done; }), resolve };
};
const NOTE = [DraftType.NOTES, 'plan'] as const;
let saves: InstanceType<typeof FailedSaves>;
beforeEach(() => { vi.useFakeTimers(); toast.error.mockClear(); toast.dismiss.mockClear(); saves = new FailedSaves(); });
afterEach(() => { saves.stop(); vi.useRealTimers(); });

describe('BUG-200 FailedSaves', () => {
  it('counts only the newest save of a file', async () => {
    const [older, newer] = [deferred(), deferred()];
    const both = [saves.run(...NOTE, () => older.promise), saves.run(...NOTE, () => newer.promise)];
    newer.resolve(true);
    older.resolve(false);
    await Promise.all(both);
    expect(saves.size).toBe(0);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('does not take an older success for the newest edit', async () => {
    const [older, newer] = [deferred(), deferred()];
    const both = [saves.run(...NOTE, () => older.promise), saves.run(...NOTE, () => newer.promise)];
    newer.resolve(false);
    await both[1];
    older.resolve(true);
    await both[0];
    expect(saves.has(...NOTE)).toBe(true);
  });

  it('waits for a save that runs instead of trying an older edit again', async () => {
    const retry = vi.fn(async () => true);
    await saves.run(...NOTE, async () => false, retry);
    const newer = deferred();
    const running = saves.run(...NOTE, () => newer.promise);
    const retried = saves.retry();
    newer.resolve(true);
    await running;
    expect(await retried).toBe(true);
    expect(retry).not.toHaveBeenCalled();
  });

  it('keeps a save that throws, passes its error on, and tells when it is stored', async () => {
    saves.onSettled = vi.fn();
    const save = vi.fn().mockRejectedValueOnce(new Error('No space left')).mockResolvedValue(true);
    await expect(saves.run(...NOTE, save)).rejects.toThrow('No space left');
    await vi.advanceTimersByTimeAsync(5000);
    expect(saves.size).toBe(0);
    expect(saves.onSettled).toHaveBeenCalledWith(...NOTE, 'stored');
  });

  it('starts with short waits again for a failure after everything was stored', async () => {
    let isFull = true;
    const save = vi.fn(async () => !isFull);
    await saves.run(...NOTE, save);
    await vi.advanceTimersByTimeAsync(16000);
    isFull = false;
    await saves.retry();
    isFull = true;
    save.mockClear();
    await saves.run(...NOTE, save);
    await vi.advanceTimersByTimeAsync(5100);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('tries nothing while the server version replaces the content', async () => {
    const retry = vi.fn(async () => true);
    await saves.run(...NOTE, async () => false, retry);
    await saves.holdDuring(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(retry).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10000);
    expect(retry).toHaveBeenCalledOnce();
  });

  it('is silent after the workspace is gone', async () => {
    const late = deferred();
    const running = saves.run(...NOTE, () => late.promise);
    saves.stop();
    late.resolve(false);
    await running;
    expect(saves.size).toBe(0);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('stops leaving only for an edit that is not stored', async () => {
    expect(await savedBeforeLeaving(async () => {})).toBe(true);
    expect(await savedBeforeLeaving(async () => { throw new UnsavedChangesError(); })).toBe(false);
    await expect(savedBeforeLeaving(async () => { throw new Error('other'); })).rejects.toThrow('other');
  });

  it('saves the newest title, and content only when the list has it', () => {
    const saved = { id: 1, uid: 'a', title: 'Old', data: 'edit' };
    expect(newestFile([{ id: 1, uid: 'a', title: 'New', data: undefined as unknown as string }], saved, 'title', 'data')).toEqual({ ...saved, title: 'New' });
    expect(newestFile([], saved, 'title')).toEqual(saved);
  });

  it('leaves the message to the file row while that is on screen', async () => {
    const hide = saves.showInRow(DraftType.NOTES, ['plan', 7]);
    await saves.run(...NOTE, async () => false);
    expect(toast.error).not.toHaveBeenCalled();
    expect(saves.has(...NOTE)).toBe(true);
    hide();
    expect(toast.error).toHaveBeenCalledTimes(1);

    saves.showInRow(DraftType.NOTES, ['plan']);
    expect(toast.dismiss).toHaveBeenCalledWith('unsaved:notes:plan');
  });
});
