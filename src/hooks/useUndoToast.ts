import { useCallback, useEffect, useRef } from 'react';
import { named, notify } from '@/lib/notify';

let count = 0;

/**
 * "users deleted", with Undo: a canvas deletes at once, because Undo brings everything back. Undo takes back only the last
 * edit, so the next edit, an Undo by keyboard and another file take the message away with `forget`. Each canvas has its
 * own message, so an edit in one pane leaves the one of the other alone.
 */
export function useUndoToast() {
  const id = useRef('');
  if (!id.current) id.current = `undo:${count += 1}`;
  const isShown = useRef(false);
  /** Set on every render: the message stays while the canvas goes on rendering. */
  const undoRef = useRef<() => void>(() => {});

  const forget = useCallback(() => {
    if (!isShown.current) return;
    isShown.current = false;
    notify.dismiss(id.current);
  }, []);
  useEffect(() => forget, [forget]);

  /** `name` is cut off when it is too long, `rest` never is. */
  const tell = useCallback((name: string, rest: string, description?: string) => {
    isShown.current = true;
    notify.success(name ? named(name, rest) : rest, {
      id: id.current, description,
      action: { label: 'Undo', onClick: () => { isShown.current = false; undoRef.current(); } },
    });
  }, []);

  return { tell, forget, undoRef };
}

/** "1 relationship deleted too", or nothing when none was. */
export const deletedToo = (count: number, noun: string): string | undefined =>
  count > 0 ? `${count} ${noun}${count === 1 ? '' : 's'} deleted too` : undefined;
