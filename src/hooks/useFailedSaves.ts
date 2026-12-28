import { useEffect, useState, useSyncExternalStore } from 'react';
import { FailedSaves } from '../lib/failed-saves';

/** The edits of this workspace that the browser refused to store (BUG-200). They warn before the tab closes. */
export function useFailedSaves(onSettled: FailedSaves['onSettled']) {
  const [failedSaves] = useState(() => new FailedSaves());
  failedSaves.onSettled = onSettled;
  const hasFailedSaves = useSyncExternalStore(failedSaves.subscribe, () => failedSaves.size > 0);

  useEffect(() => {
    failedSaves.start();
    const retryWhenVisible = () => {
      if (document.visibilityState === 'visible' && failedSaves.size > 0) void failedSaves.retry();
    };
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!failedSaves.isUnsaved) return;
      event.preventDefault();
      event.returnValue = '';
    };
    document.addEventListener('visibilitychange', retryWhenVisible);
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', retryWhenVisible);
      window.removeEventListener('beforeunload', warnBeforeUnload);
      failedSaves.stop();
    };
  }, [failedSaves]);

  return { failedSaves, hasFailedSaves };
}
