import { useEffect, useRef, useState } from 'react';
import type { WaitingEditRef } from './useWaitingTableEdit';

/**
 * The text of a field beside the table editor, such as the name of a constraint. While it is typed it waits in the same
 * ref as an edit of a table, so everything that leaves the editor, the file or the page saves it too (BUG-183, BUG-188).
 */
export function useWaitingText(value: string, save: (text: string) => void | Promise<void | boolean>, waitingEditRef: WaitingEditRef) {
  const [typed, setTyped] = useState<string | null>(null);
  const ownEditRef = useRef<WaitingEditRef['current']>(null);
  const latest = useRef({ value, save });
  latest.current = { value, save };
  const isWaiting = () => ownEditRef.current !== null && waitingEditRef.current === ownEditRef.current;

  const type = (text: string) => {
    setTyped(text);
    // A click of a moment ago may still wait there.
    if (!isWaiting()) void waitingEditRef.current?.();
    waitingEditRef.current = ownEditRef.current = ({ keepsTyping = false } = {}) => {
      if (isWaiting()) waitingEditRef.current = null;
      if (!keepsTyping) setTyped(null);
      if (text.trim() !== latest.current.value) return latest.current.save(text.trim());
    };
  };
  /** Leaving the field in any way is the same as a click outside it. */
  const leave = () => isWaiting() ? void waitingEditRef.current?.() : setTyped(null);

  useEffect(() => () => { if (isWaiting()) void waitingEditRef.current?.(); }, []);

  return { text: typed ?? value, type, leave };
}
