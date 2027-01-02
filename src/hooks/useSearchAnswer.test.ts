import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const asked = vi.hoisted(() => [] as { query: string; filter: string; signal: AbortSignal; answer: (names: string[]) => void; fail: () => void }[]);
vi.mock('@/lib/search-answer', () => ({
  askSearch: (query: string, filter: string, _isGuest: boolean, signal: AbortSignal) => new Promise((resolve, reject) => {
    asked.push({ query, filter, signal, answer: names => resolve({ files: names.map(name => ({ name })), projects: [] }), fail: () => reject(new Error('down')) });
  }),
}));

import { run, step } from '@/lib/testing-react';
import type { SearchFilter } from '@/lib/search-groups';
import { useSearchAnswer } from './useSearchAnswer';

const props = { query: '', filter: 'all' as SearchFilter, isOpen: false };
const search = async () => {
  const page = await run(() => useSearchAnswer(props.query, props.filter, props.isOpen, false));
  return {
    ...page,
    set: async (next: Partial<typeof props>) => { Object.assign(props, next); await page.render(); },
    names: () => page.result.current.answer.files.map(({ name }) => name),
    /** Lets the time between two letters pass. */
    wait: (ms = 150) => step(() => vi.advanceTimersByTime(ms)),
  };
};
beforeEach(() => { vi.useFakeTimers(); asked.length = 0; Object.assign(props, { query: '', filter: 'all', isOpen: false }); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('useSearchAnswer (ERD-014.14)', () => {
  it('asks for the latest files when it opens, and has them at once the next time', async () => {
    const page = await search();
    await page.wait();
    expect(asked).toHaveLength(0);
    await page.set({ isOpen: true });
    await page.wait(0);
    expect(asked.map(({ query }) => query)).toEqual(['']);
    await step(() => asked[0].answer(['Shop']));
    expect([page.names(), page.result.current.isWaiting]).toEqual([['Shop'], false]);
    await page.set({ isOpen: false });
    await page.set({ isOpen: true });
    expect([page.names(), page.result.current.isWaiting]).toEqual([['Shop'], true]);
    await page.wait(0);
    await step(() => asked[1].answer(['Newer', 'Shop']));
    expect(page.names()).toEqual(['Newer', 'Shop']);
  });

  it('waits until someone stops typing, and asks only for the last text', async () => {
    const page = await search();
    await page.set({ isOpen: true });
    await page.wait(0);
    for (const query of ['o', 'or', 'ord']) { await page.set({ query }); await page.wait(100); }
    expect(asked.map(({ query }) => query)).toEqual(['']);
    await page.wait(50);
    expect(asked.map(({ query }) => query)).toEqual(['', 'ord']);
  });

  it('drops an answer that comes too late', async () => {
    const page = await search();
    await page.set({ isOpen: true, query: 'o' });
    await page.wait();
    await page.set({ query: 'or' });
    await page.wait();
    expect(asked[0].signal.aborted).toBe(true);
    await step(() => asked[1].answer(['Orders']));
    await step(() => asked[0].answer(['Old answer']));
    expect(page.names()).toEqual(['Orders']);
  });

  it('asks again for another type, and keeps what it knows until then', async () => {
    const page = await search();
    await page.set({ isOpen: true });
    await page.wait(0);
    await step(() => asked[0].answer(['Shop']));
    await page.set({ filter: 'notes' });
    expect([page.names(), page.result.current.isWaiting]).toEqual([['Shop'], true]);
    await page.wait(0);
    expect(asked[1]).toMatchObject({ query: '', filter: 'notes' });
  });

  it('forgets every name when the server refuses, and can ask again', async () => {
    const page = await search();
    await page.set({ isOpen: true });
    await page.wait(0);
    await step(() => asked[0].answer(['Shop']));
    await page.set({ query: 's' });
    await page.wait();
    await step(() => asked[1].fail());
    expect([page.names(), page.result.current.hasFailed, page.result.current.isWaiting]).toEqual([[], true, false]);
    await step(() => page.result.current.retry());
    expect(page.result.current).toMatchObject({ hasFailed: false, isWaiting: true });
    await page.wait();
    await step(() => asked[2].answer(['Shop']));
    expect(page.names()).toEqual(['Shop']);
  });
});
