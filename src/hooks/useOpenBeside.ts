import { Columns2 } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { requestFilePane } from '@/lib/file-panes';
import { splitBlockedReason } from '@/lib/file-tabs';
import { FILE_ROUTES, fileKey, type ListedFile } from '@/lib/listed-file';
import type { FileTypeKey } from '@/lib/file-types';
import { notify } from '@/lib/notify';
import { useWorkspace } from '@/providers/WorkspaceContext';
import { useIsMobile } from './use-mobile';
import type { FileAction } from './useFileActions';

/** The open file, by the names a list can have for it: the one in the address, or the one of the file in use in split view. */
export function useOpenFileKeys(): string[] {
  const { pathname } = useLocation();
  const { activeDocument, view } = useWorkspace();
  const [, route, id] = pathname.match(/^(\/[^/]+)\/([^/]+)$/) ?? [];
  const type = (Object.keys(FILE_ROUTES) as FileTypeKey[]).find(key => FILE_ROUTES[key] === route);
  if (!type) return [];
  const uid = activeDocument?.uid ?? activeDocument?.id;
  return type !== 'db-client' && uid != null ? [`${view}:${uid}`] : [`${type}:${decodeURIComponent(id)}`];
}

/** "Open in split view" for a file of the Project that is open, beside the file in use; null for any other file. */
export function useOpenBeside(openKeys: string[]) {
  const { activeDocument } = useWorkspace();
  const isPhone = useIsMobile();
  const projectId = activeDocument?.project_id ?? activeDocument?.projectId;
  return (file: ListedFile): FileAction | null => {
    const { type, uid, title, projectId: ofProject } = file;
    if (isPhone || type === 'db-client' || !openKeys.length || openKeys[0].startsWith('db-client:')) return null;
    if (ofProject === null || String(projectId) !== ofProject || openKeys.includes(fileKey(file))) return null;
    const open = () => {
      const reason = splitBlockedReason(!window.matchMedia('(min-width: 1024px)').matches, false);
      if (reason) notify.info(reason);
      else requestFilePane({ type, uid, title, projectId: ofProject });
    };
    return { key: 'split', label: 'Open in split view', icon: Columns2, onSelect: open };
  };
}
