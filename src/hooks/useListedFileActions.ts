import { Copy, Pencil, Trash2 } from 'lucide-react';
import { isFileCreator } from '@/lib/fileOwnership';
import { findFilePane } from '@/lib/file-panes';
import { copyFilePath, fileKey, type ListedFile } from '@/lib/listed-file';
import { useWorkspace } from '@/providers/WorkspaceContext';
import { projectPath, type FileAction } from './useFileActions';
import { useMoveToTrash } from './useMoveToTrash';
import { useOpenFileKeys } from './useOpenBeside';
import { usePinAction } from './usePinAction';

/** A Manager can limit the creator of a Project to Viewer or Commenter, which also covers the files they made in it (COL-007). */
export const isLimitedCreator = (project: any, userId: string | undefined, isGuest: boolean): boolean =>
  !isGuest && isFileCreator(project, userId) && ['viewer', 'commenter'].includes(project?.access_role ?? project?.accessRole);

/** What the user may do with a file that a list shows, in the order of the menu. An open file has more: `useFileActions`. */
export function useListedFileActions(onEdit: (file: ListedFile) => void) {
  const workspace = useWorkspace();
  const moveToTrash = useMoveToTrash();
  const pinAction = usePinAction();
  const openKeys = useOpenFileKeys();
  const { isGuest, isOnline, user } = workspace;
  const projectOf = (file: ListedFile) => workspace.projects.find((item: any) => String(item.id) === file.projectId);
  const trash = (file: ListedFile) => {
    const { type, uid, title, projectId } = file;
    const isOpen = openKeys.includes(fileKey(file)) || findFilePane(file) !== null;
    const next = projectPath(projectId === null ? null : projectOf(file) ?? { id: projectId, name: file.projectName ?? '' });
    void moveToTrash({ type, uid, name: title }, isOpen ? { file: { type, uid, title, projectId: projectId ?? '' }, next } : undefined);
  };

  return (file: ListedFile): FileAction[] => {
    const isDbClient = file.type === 'db-client';
    const row = { user_id: file.userId, project_id: file.projectId };
    const isLimited = isLimitedCreator(projectOf(file), user?.id, isGuest);
    const isOwner = isDbClient || (isFileCreator(row, user?.id, isGuest) && !isLimited);
    const canEdit = isOwner || (!isLimited && !workspace.isReadOnlyFile(row));
    const actions: (FileAction | null | false)[] = [
      pinAction(file),
      // The same dialog moves a file to another Project, which only its creator may do.
      canEdit && { key: 'rename', label: isOwner && !isDbClient ? 'Rename or move' : 'Rename', icon: Pencil, startsGroup: true, disabled: !isOnline, onSelect: () => onEdit(file) },
      { key: 'path', label: 'Copy Path', icon: Copy, startsGroup: !canEdit, onSelect: () => void copyFilePath(file.type, file.projectName ?? 'No Workspace', file.title) },
      isOwner && { key: 'trash', label: 'Move to Trash', icon: Trash2, isDestructive: true, startsGroup: true, disabled: !isOnline, onSelect: () => trash(file) },
    ];
    return actions.filter((action): action is FileAction => Boolean(action));
  };
}
