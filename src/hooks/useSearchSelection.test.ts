import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Folder } from 'lucide-react';
import { run, step } from '@/lib/testing-react';
import type { SearchItem } from '@/lib/search-groups';
import { useSearchSelection, type SearchState } from './useSearchSelection';

const list = (...names: string[]): SearchItem[] => names.map(name => ({ key: name, name, icon: Folder, detail: '', open: () => {} }));
const onRun = vi.fn();
const props = { items: list(), scope: 'all:', state: 'ready' as SearchState };
const selection = async (start: Partial<typeof props>) => {
  Object.assign(props, start);
  const page = await run(() => useSearchSelection({ ...props, onRun }));
  return {
    ...page,
    set: async (next: Partial<typeof props>) => { Object.assign(props, next); await page.render(); },
    press: async (key: string, rest: object = {}) => {
      const event = { key, metaKey: false, ctrlKey: false, preventDefault: vi.fn(), nativeEvent: { isComposing: false }, ...rest };
      await step(() => page.result.current.onKeyDown(event as any));
      return event;
    },
    selected: () => page.result.current.selected?.name,
  };
};
beforeEach(() => { onRun.mockReset(); Object.assign(props, { items: list('a', 'b', 'c'), scope: 'all:', state: 'ready' }); });
afterEach(() => vi.unstubAllGlobals());

describe('useSearchSelection (ERD-014.14)', () => {
  it('starts at the first result and goes around with the arrows', async () => {
    const page = await selection({});
    expect(page.selected()).toBe('a');
    await page.press('ArrowUp');
    expect(page.selected()).toBe('c');
    await page.press('ArrowDown');
    await page.press('ArrowDown');
    expect([page.selected(), page.result.current.isByKey]).toEqual(['b', true]);
    await page.press('Enter');
    expect(onRun).toHaveBeenCalledExactlyOnceWith(props.items[1], false);
  });

  it.each([{ metaKey: true }, { ctrlKey: true }])('opens beside with %j', async keys => {
    const page = await selection({});
    await page.press('Enter', keys);
    expect(onRun).toHaveBeenCalledExactlyOnceWith(props.items[0], true);
  });

  it('follows the picked result when the list changes, and starts again with another text', async () => {
    const page = await selection({});
    await page.press('ArrowDown');
    await page.set({ items: list('new', 'a', 'b') });
    expect(page.selected()).toBe('b');
    await page.set({ scope: 'all:x', items: list('a', 'b') });
    expect(page.selected()).toBe('a');
  });

  it('selects the first result again after it was closed', async () => {
    const page = await selection({});
    await page.press('ArrowDown');
    await page.set({ state: 'off' });
    await page.set({ state: 'ready' });
    expect(page.selected()).toBe('a');
  });

  it('opens the first result of the answer when Enter comes before it', async () => {
    const page = await selection({ state: 'waiting', items: list('old') });
    await page.press('Enter');
    expect(onRun).not.toHaveBeenCalled();
    await page.set({ state: 'ready', items: list('best', 'old') });
    expect(onRun).toHaveBeenCalledExactlyOnceWith(props.items[0], false);
  });

  it.each([
    ['someone types on', { scope: 'all:xy' }],
    ['Search is closed or the answer failed', { state: 'off' as const }],
  ])('forgets that Enter when %s', async (_what, next) => {
    const page = await selection({ state: 'waiting', items: list('old') });
    await page.press('Enter');
    await page.set(next);
    await page.set({ state: 'ready', items: list('other') });
    expect(onRun).not.toHaveBeenCalled();
  });

  it('opens a result that was picked with the arrows while the answer is on its way', async () => {
    const page = await selection({ state: 'waiting' });
    await page.press('ArrowDown');
    await page.press('Enter');
    expect(onRun).toHaveBeenCalledExactlyOnceWith(props.items[1], false);
  });

  it('leaves the keys alone while a word is composed', async () => {
    const page = await selection({});
    const event = await page.press('Enter', { nativeEvent: { isComposing: true } });
    expect([event.preventDefault.mock.calls.length, onRun.mock.calls.length]).toEqual([0, 0]);
  });
});
