import { afterEach, describe, expect, it, vi } from 'vitest';
import { run, step } from '@/lib/testing-react';
import type { WaitingEditRef } from './useWaitingTableEdit';
import { useWaitingText } from './useWaitingText';

afterEach(() => vi.unstubAllGlobals());

const field = async (value = 'fk_old') => {
  const save = vi.fn(async (_text: string) => {});
  const waiting: WaitingEditRef = { current: null };
  return { save, waiting, ...await run(() => useWaitingText(value, save, waiting)) };
};

describe('text of a field beside the table editor', () => {
  it('waits while it is typed, and is saved when the field is left', async () => {
    const { result, save, waiting } = await field();
    await step(() => result.current.type('fk_new '));
    expect(result.current.text).toBe('fk_new ');
    expect(save).not.toHaveBeenCalled();
    expect(waiting.current).not.toBeNull();
    await step(() => result.current.leave());
    expect(save.mock.calls).toEqual([['fk_new']]);
    expect(waiting.current).toBeNull();
  });

  it('is saved when the field is taken away without a blur', async () => {
    const { result, save, unmount } = await field();
    await step(() => result.current.type('fk_new'));
    await unmount();
    expect(save.mock.calls).toEqual([['fk_new']]);
  });

  it('is saved and stays on screen when the tab is hidden', async () => {
    const { result, save, waiting } = await field();
    await step(() => result.current.type('fk_ne'));
    await step(() => waiting.current?.({ keepsTyping: true }));
    expect(save.mock.calls).toEqual([['fk_ne']]);
    expect(result.current.text).toBe('fk_ne');
    await step(() => result.current.type('fk_new'));
    await step(() => result.current.leave());
    expect(save.mock.lastCall).toEqual(['fk_new']);
  });

  it('saves nothing when the text is the same again', async () => {
    const { result, save } = await field();
    await step(() => result.current.type('fk_old'));
    await step(() => result.current.leave());
    expect(save).not.toHaveBeenCalled();
  });

  it('sends an edit of the table that still waits first', async () => {
    const { result, waiting } = await field();
    const edit = vi.fn();
    waiting.current = edit;
    await step(() => result.current.type('fk_new'));
    expect(edit).toHaveBeenCalledOnce();
  });
});
