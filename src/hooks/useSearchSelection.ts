import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { SearchItem } from '@/lib/search-groups';

/** `waiting`: the answer for what is typed now is still on its way. `off`: Search is closed, or that answer failed. */
export type SearchState = 'off' | 'waiting' | 'ready';

/**
 * Which result is selected and what the keys do. The focus stays in the text field. The first result is selected until the
 * person picks another one, also when a later answer puts a better one first.
 */
export function useSearchSelection({ items, scope, state, onRun }: {
  items: SearchItem[];
  /** The query and the filter: another one starts again at the first result. */
  scope: string;
  state: SearchState;
  onRun: (item: SearchItem, isBeside: boolean) => void;
}) {
  const [picked, setPicked] = useState<{ scope: string; key: string; isByKey: boolean } | null>(null);
  const at = picked?.scope === scope ? items.findIndex(item => item.key === picked.key) : -1;
  const selected: SearchItem | undefined = items[Math.max(0, at)];
  const pick = (item: SearchItem | undefined, isByKey: boolean) => { if (item) setPicked({ scope, key: item.key, isByKey }); };

  // Enter right after the last letter means the first result of that text, not of the list that is still on screen.
  const waitingEnter = useRef<{ scope: string; isBeside: boolean } | null>(null);
  useEffect(() => {
    const enter = waitingEnter.current;
    if (!enter || (enter.scope === scope && state === 'waiting')) return;
    waitingEnter.current = null;
    if (enter.scope === scope && state === 'ready' && selected) onRun(selected, enter.isBeside);
  }, [scope, state, items]);
  useEffect(() => { if (state === 'off') setPicked(null); }, [state]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (move) {
      event.preventDefault();
      waitingEnter.current = null;
      pick(items[(Math.max(0, at) + move + items.length) % items.length], true);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const isBeside = event.metaKey || event.ctrlKey;
      if (state === 'waiting' && at < 0) waitingEnter.current = { scope, isBeside };
      else if (selected) onRun(selected, isBeside);
    }
  };
  return { selected, isByKey: Boolean(picked?.isByKey), onKeyDown, onPoint: (item: SearchItem) => { if (item !== selected) pick(item, false); } };
}
