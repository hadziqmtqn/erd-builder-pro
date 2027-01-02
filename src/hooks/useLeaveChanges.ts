import { useRef, useState } from 'react';
import { useLeaveGuard } from './useLeaveGuard';

interface LeaveChanges {
  /** True while the page has changes that are not in the database yet. */
  isDirty: boolean;
  /** Writes them. It throws with the reason when the database refuses them. */
  store: () => Promise<unknown>;
}

/** Holds a page with changes until the user has answered the question of `LeaveChangesDialog`. */
export function useLeaveChanges({ isDirty, store }: LeaveChanges) {
  const answerRef = useRef<((mayLeave: boolean) => void) | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const answer = (mayLeave: boolean) => {
    setIsAsking(false);
    answerRef.current?.(mayLeave);
    answerRef.current = null;
  };
  useLeaveGuard(isDirty, () => new Promise<boolean>(resolve => {
    // A second request, such as Back after a click, takes the place of the first one.
    answerRef.current?.(false);
    answerRef.current = resolve;
    setIsAsking(true);
  }));

  return {
    isAsking,
    /** The reason when nothing was saved: then the question stays. */
    save: async (): Promise<true | string> => {
      try {
        await store();
      } catch (error) {
        return (error as Error).message || 'The database did not answer. Try again.';
      }
      answer(true);
      return true;
    },
    discard: () => answer(true),
    stay: () => answer(false),
  };
}
