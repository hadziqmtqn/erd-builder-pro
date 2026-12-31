import { useEffect, useMemo, useState } from 'react';
import { useWorkspace } from '@/providers/WorkspaceContext';
import {
  inMemoryCompanionFiles, loadGuestCompanionFiles, loadSignedInCompanionFiles, mergeCompanionFiles,
  type CompanionFile, type CompanionType,
} from '@/lib/companion-files';

export type CompanionFilesStatus = 'loading' | 'ready' | 'error';

const NO_FILES: CompanionFile[] = [];

/** The Project's files for the Notes "Open preview" picker; `status` stays `loading` until the list is known (BUG-160). */
export function useCompanionFiles(type: CompanionType, projectId: string | number | null | undefined) {
  const { user, isGuest, diagrams, flowcharts, drawings } = useWorkspace();
  const userId = user?.id;
  const requestKey = `${type}:${projectId ?? ''}`;
  const [result, setResult] = useState<{ key: string; status: CompanionFilesStatus; files: CompanionFile[] }>({
    key: '', status: 'loading', files: [],
  });

  useEffect(() => {
    if (!isGuest && userId == null) return;
    let cancelled = false;
    const request = isGuest ? loadGuestCompanionFiles(type, projectId) : loadSignedInCompanionFiles(type, projectId, userId);
    request
      .then(files => { if (!cancelled) setResult({ key: requestKey, status: 'ready', files }); })
      .catch(() => { if (!cancelled) setResult({ key: requestKey, status: 'error', files: [] }); });
    return () => { cancelled = true; };
  }, [requestKey, type, projectId, isGuest, userId]);

  const inMemory = useMemo(
    () => inMemoryCompanionFiles(type, projectId, type === 'erd' ? diagrams : type === 'flowchart' ? flowcharts : drawings),
    [type, projectId, diagrams, flowcharts, drawings],
  );
  const current = result.key === requestKey ? result : { status: 'loading' as const, files: NO_FILES };
  const files = useMemo(() => mergeCompanionFiles(current.files, inMemory), [current.files, inMemory]);
  return { status: current.status, files };
}
