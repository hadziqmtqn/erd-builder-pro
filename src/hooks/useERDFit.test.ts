import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const flow = vi.hoisted(() => ({ view: { x: 0, y: 0, zoom: 1 }, setViewport: vi.fn() }));
vi.mock('@xyflow/react', () => ({ useReactFlow: () => ({ getViewport: () => flow.view, setViewport: flow.setViewport }) }));

import { run, step } from '@/lib/testing-react';
import { tableRect } from './useERDCanvasFocus';
import { useERDFit } from './useERDFit';

const table = (id: string, x: number, y: number) => ({ id, position: { x, y }, measured: { width: 220, height: 200 }, data: { id, name: id, columns: [] } }) as any;
const nodes = [table('a', 0, 0), table('b', 1500, 900), table('c', 3000, 1800)];
const open = (isPhone: boolean, more = {}) => {
  const size = isPhone ? { width: 390, height: 600 } : { width: 1000, height: 700 };
  const camera = { canvasSize: () => size, glide: async (view: typeof flow.view) => { flow.setViewport(view); }, stop() {}, rectOf: tableRect } as any;
  const canvasRef = { current: null };
  return run(() => useERDFit({ canvasRef, area: null, camera, nodes, isReady: true, isPhone, ...more }));
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (next: () => void) => setTimeout(next, 16));
  flow.setViewport.mockImplementation((view: typeof flow.view) => { flow.view = view; });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('ERD-014.3 the view of an ERD', () => {
  it('stays readable on a phone when it is fitted again, until Fit View asks for all tables', async () => {
    const { result, unmount } = await open(true);
    await step(() => vi.advanceTimersByTimeAsync(400));
    expect(flow.view.zoom).toBeGreaterThan(0.9);
    await step(() => result.current.refit());
    expect(flow.view.zoom).toBeGreaterThan(0.9);
    await step(() => result.current.fitView());
    const all = flow.view;
    expect(all.zoom).toBeLessThan(0.3);
    await step(() => result.current.refit());
    expect(flow.view).toEqual(all);
    await unmount();
  });

  it('is not fitted again after the user went to a table or a comment, also right after the file opened', async () => {
    const { result, unmount } = await open(false);
    const chosen = { x: -500, y: -300, zoom: 1 };
    await step(() => { result.current.userMoved(); flow.view = chosen; });
    await step(() => vi.advanceTimersByTimeAsync(400));
    expect(result.current.refit()).toBe(false);
    expect(flow.view).toEqual(chosen);
    await unmount();
  });
});
