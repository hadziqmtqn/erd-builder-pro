import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];

let stored: Map<string, string>;
let root: { dataset: Record<string, string>; classList: Set<string> };
let device: string[];
const matchMedia = (query: string) => ({ matches: device.some(part => query.includes(part)) });
const localStorage = { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); } };
/** What the page looks like before the app runs. */
const firstPaint = () => {
  root = { dataset: {}, classList: new Set() };
  runInNewContext(script, { document: { documentElement: root }, localStorage, window: { matchMedia } });
  return { ...root.dataset, isDark: root.classList.has('dark') };
};
const load = async () => { vi.resetModules(); return import('./appearance'); };

beforeEach(() => {
  stored = new Map(); device = []; root = { dataset: {}, classList: new Set() };
  vi.stubGlobal('localStorage', localStorage);
  vi.stubGlobal('document', { get documentElement() { return root; } });
  vi.stubGlobal('window', { matchMedia });
});
afterEach(() => vi.unstubAllGlobals());

describe('ERD-014.17 Appearance', () => {
  it('starts with Graphite, Geist and all effects', async () => {
    expect((await load()).getAppearance()).toEqual({ accent: 'graphite', font: 'geist', reduceEffects: false });
    expect(firstPaint()).toEqual({ accent: 'graphite', font: 'geist', effects: 'full', isDark: false });
  });

  it('shows a choice at once, and before the first paint after a reload', async () => {
    const { setAppearance } = await load();
    setAppearance({ accent: 'blue' });
    setAppearance({ font: 'system' });
    setAppearance({ reduceEffects: true });
    const now = { ...root.dataset };
    expect(now).toEqual({ accent: 'blue', font: 'system', effects: 'reduce' });
    expect(firstPaint()).toMatchObject(now);
    expect((await load()).getAppearance()).toEqual({ accent: 'blue', font: 'system', reduceEffects: true });
  });

  it.each([
    ['dark', false, true], ['light', true, false], ['system', true, true], ['system', false, false], [null, true, true], [null, false, false],
  ])('reads the theme %s that was saved before, on a device that is dark: %s', (theme, isDeviceDark, isDark) => {
    if (theme) stored.set('erd-builder-theme', theme);
    if (isDeviceDark) device = ['dark'];
    expect(firstPaint().isDark).toBe(isDark);
  });

  it('moves nothing when the switch is on or the device asks for less motion', async () => {
    const { reducesMotion, scrollBehavior, setAppearance } = await load();
    expect([reducesMotion(), scrollBehavior()]).toEqual([false, 'smooth']);
    device = ['prefers-reduced-motion'];
    expect([reducesMotion(), scrollBehavior()]).toEqual([true, 'auto']);
    device = [];
    setAppearance({ reduceEffects: true });
    expect([reducesMotion(), scrollBehavior()]).toEqual([true, 'auto']);
  });

  it('applies a choice that the browser cannot store', async () => {
    const { getAppearance, setAppearance } = await load();
    vi.stubGlobal('localStorage', { ...localStorage, setItem: () => { throw new Error('QuotaExceededError'); } });
    expect(() => setAppearance({ accent: 'blue' })).toThrow('QuotaExceededError');
    expect([root.dataset.accent, getAppearance().accent]).toEqual(['blue', 'blue']);
  });
});
