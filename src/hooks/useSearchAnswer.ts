import { useEffect, useRef, useState } from 'react';
import { askSearch, type SearchAnswer } from '@/lib/search-answer';
import type { SearchFilter } from '@/lib/search-groups';

/** Long enough to leave out the letters in the middle of a word, too short to notice. */
const TYPING_MS = 150;
const NOTHING: SearchAnswer = { files: [], projects: [] };
const RECENT = 'all:';

/**
 * The answer of the server, or of this browser for a Guest. Until it is there, `answer` holds what is known already: the
 * recent files of the last time, or what an earlier query found, which the list then filters with the new one.
 */
export function useSearchAnswer(query: string, filter: SearchFilter, isOpen: boolean, isGuest: boolean) {
  const key = `${filter}:${query}`;
  const [recent, setRecent] = useState<SearchAnswer>();
  const [last, setLast] = useState<{ key: string; answer: SearchAnswer }>();
  /** The request that is done, answered or not. Opening Search again asks again. */
  const [done, setDone] = useState<{ key: string; hasFailed: boolean }>();
  const [attempt, setAttempt] = useState(0);
  const wasOpen = useRef(false);

  useEffect(() => {
    setDone(undefined);
    const isOpening = isOpen && !wasOpen.current;
    wasOpen.current = isOpen;
    if (!isOpen) return;
    if (isOpening) setLast(undefined);
    const request = new AbortController();
    const timer = setTimeout(() => {
      askSearch(query, filter, isGuest, request.signal).then(answer => {
        if (request.signal.aborted) return;
        if (key === RECENT) setRecent(answer);
        setLast({ key, answer });
        setDone({ key, hasFailed: false });
      }, () => {
        if (request.signal.aborted) return;
        // The reason can be that the user may no longer open these files.
        setRecent(undefined);
        setLast(undefined);
        setDone({ key, hasFailed: true });
      });
    }, isOpening || !query ? 0 : TYPING_MS);
    return () => { clearTimeout(timer); request.abort(); };
  }, [key, isOpen, isGuest, attempt]);

  const known = query || last?.key === key ? last?.answer : undefined;
  return {
    answer: known ?? recent ?? NOTHING,
    isWaiting: isOpen && done?.key !== key,
    hasFailed: done?.key === key && done.hasFailed,
    retry: () => setAttempt(count => count + 1),
  };
}
