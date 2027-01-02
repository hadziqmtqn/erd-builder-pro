import { useSyncExternalStore } from 'react';

const QUERY = '(pointer: coarse)';
const subscribe = (onChange: () => void) => {
  const query = window.matchMedia(QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};

/** Whether the main pointer is a finger. Only for sizes that JavaScript has to know; CSS has `pointer-coarse:`. */
export const useIsTouch = (): boolean => useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
