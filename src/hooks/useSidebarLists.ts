import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useFileEdits } from '@/lib/file-edits';
import { followPinnedFiles } from '@/lib/pinned-files';
import { followProjectCounts } from '@/lib/project-counts';
import { useTrashVersion } from '@/lib/trashed-files';
import { useWorkspace } from '@/providers/WorkspaceContext';

/**
 * Keeps the pinned files and the number of files of each Project up to date, for every screen that shows them. They load
 * again when the user opens another page or the Projects load again, because someone else may have changed them.
 */
export function useSidebarLists(userId: string | null, activeTeamId: string | null, projects: unknown): void {
  const { isGuest } = useWorkspace();
  const { pathname } = useLocation();
  const trash = useTrashVersion();
  const edits = useFileEdits();
  useEffect(() => {
    const scope = userId === null ? null : { userId, workspace: activeTeamId ?? 'personal', isGuest };
    followPinnedFiles(scope);
    followProjectCounts(scope);
  }, [userId, activeTeamId, isGuest, projects, pathname, trash, edits]);
  useEffect(() => () => { followPinnedFiles(null); followProjectCounts(null); }, []);
}
