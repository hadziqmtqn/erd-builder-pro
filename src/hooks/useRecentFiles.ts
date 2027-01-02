import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/api';

interface RecentFilesScope {
  isGuest: boolean;
  user: unknown;
  teamScopeVersion: number;
  /** The list from `useProjects`: every reload makes a new array, and that asks for the recent files again. */
  projects: unknown;
}

/** The recent files of the Dashboard. A guest's files come from the browser storage, so the caller sets those. */
export function useRecentFiles({ isGuest, user, teamScopeVersion, projects }: RecentFilesScope) {
  const [serverRecentDocs, setServerRecentDocs] = useState<any[] | null>(null);
  const [recentReady, setRecentReady] = useState(false);
  // Requests are numbered: an answer is used only when it is newer than `settled`.
  const recentRequests = useRef({ sent: 0, settled: 0 });

  // Only another user or Team clears the list, before the screen is painted, and drops the answers still on their way.
  useLayoutEffect(() => {
    if (isGuest) return;
    setServerRecentDocs(null);
    setRecentReady(!user);
    const requests = recentRequests.current;
    return () => { requests.settled = requests.sent; };
  }, [isGuest, teamScopeVersion, user]);

  // Creating, deleting or restoring a file or Project, or applying an approved AI agent change, reloads the Projects
  // (BUG-158). The first request does not wait for them, and their arrival does not drop its answer.
  useEffect(() => {
    if (isGuest || !user) return;

    const requests = recentRequests.current;
    const request = ++requests.sent;
    const fetchRecentFiles = async () => {
      try {
        const response = await apiFetch('/api/search/recent');
        if (!response.ok) return;
        const body = await response.json();
        if (request <= requests.settled) return;
        requests.settled = request;
        setServerRecentDocs(Array.isArray(body.data) ? body.data : []);
        setRecentReady(true);
      } catch {
        // Keep local dashboard data as a fallback if the API is unavailable.
      } finally {
        // A failed request only ends the wait when no newer one can still answer.
        if (request > requests.settled && request === requests.sent) setRecentReady(true);
      }
    };

    void fetchRecentFiles();
  }, [isGuest, projects, teamScopeVersion, user]);

  return { serverRecentDocs, setServerRecentDocs, recentReady, setRecentReady };
}
