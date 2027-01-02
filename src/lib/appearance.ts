import { useEffect, useSyncExternalStore } from 'react';

/** Accent, font and effects of this browser (ERD-014.17). The theme is in the workspace, under `erd-builder-theme`. */
export interface Appearance { accent: 'graphite' | 'blue'; font: 'geist' | 'system'; reduceEffects: boolean }

// The script in index.html reads the same keys and sets the same attributes before the first paint.
const ACCENT_KEY = 'erd-builder-accent';
const FONT_KEY = 'erd-builder-font';
const EFFECTS_KEY = 'erd-builder-effects';

const read = (): Appearance => ({
  accent: localStorage.getItem(ACCENT_KEY) === 'blue' ? 'blue' : 'graphite',
  font: localStorage.getItem(FONT_KEY) === 'system' ? 'system' : 'geist',
  reduceEffects: localStorage.getItem(EFFECTS_KEY) === 'reduce',
});

let current: Appearance | undefined;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export const getAppearance = (): Appearance => current ??= read();

export function setAppearance(change: Partial<Appearance>) {
  current = { ...getAppearance(), ...change };
  const { dataset } = document.documentElement;
  dataset.accent = current.accent;
  dataset.font = current.font;
  dataset.effects = current.reduceEffects ? 'reduce' : 'full';
  listeners.forEach(listener => listener());
  // Last, because a full storage throws: the choice then counts until the page is closed.
  localStorage.setItem(ACCENT_KEY, current.accent);
  localStorage.setItem(FONT_KEY, current.font);
  localStorage.setItem(EFFECTS_KEY, current.reduceEffects ? 'reduce' : 'full');
}

export const useAppearance = () => useSyncExternalStore(subscribe, getAppearance);

/** For motion that code starts. What CSS moves is stopped in src/index.css. */
export const reducesMotion = () => getAppearance().reduceEffects || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export const scrollBehavior = (): ScrollBehavior => reducesMotion() ? 'auto' : 'smooth';

const OPEN_APPEARANCE = 'workspace:open-appearance';
/** Opens the panel of the Appearance button in the top bar, from anywhere. */
export const openAppearance = () => { window.dispatchEvent(new Event(OPEN_APPEARANCE)); };
/** For that button. `open` must stay the same function. */
export function useOpenAppearance(open: () => void): void {
  useEffect(() => {
    window.addEventListener(OPEN_APPEARANCE, open);
    return () => window.removeEventListener(OPEN_APPEARANCE, open);
  }, [open]);
}
