import { useRef, useState } from 'react';
import type { FileLoadFailure } from '../lib/file-load';

/**
 * Which Note or Flowchart is being opened, and why the last one could not be. After a failure no file is open, so there is
 * no editor and nothing to save (BUG-204).
 */
export function useFileOpening(closeFile: () => void) {
  const [loadFailure, setLoadFailure] = useState<FileLoadFailure | null>(null);
  const openedUid = useRef<string | null>(null);

  return {
    loadFailure,
    start: (uid: string) => { openedUid.current = uid; },
    /** Another file was opened after this one, so an answer for this one is too late. */
    isLeft: (uid: string) => openedUid.current !== uid,
    succeed: () => setLoadFailure(null),
    fail: (uid: string, reason: FileLoadFailure['reason']) => {
      setLoadFailure({ uid, reason });
      closeFile();
    },
  };
}
