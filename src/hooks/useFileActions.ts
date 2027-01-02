import { BarChart3, Calculator, Copy, CopyPlus, History, Link2, Pencil, RefreshCw, Trash2, Upload, type LucideIcon } from 'lucide-react';
import { useAIAction } from '@/contexts/AIActionContext';
import { useWorkspace } from '@/providers/WorkspaceContext';
import { copyText } from '@/lib/clipboard';
import { isFileCreator } from '@/lib/fileOwnership';
import { copyFilePath } from '@/lib/listed-file';
import { notify } from '@/lib/notify';
import { publicLink } from '@/lib/share-settings';
import { UNASSIGNED_PROJECT } from '@/lib/file-types';
import { useMoveToTrash } from './useMoveToTrash';
import { usePinAction } from './usePinAction';
import type { OpenFile } from './useOpenFile';

export interface FileAction {
  key: string;
  label: string;
  icon: LucideIcon;
  onSelect?: () => void;
  disabled?: boolean;
  shortcut?: string;
  isDestructive?: boolean;
  /** Starts a new group in the menu. */
  startsGroup?: boolean;
}

/** What the user may do with an open file, in the order of the menu. An action that does not belong to the file is left out. */
export function useFileActions(file: OpenFile, { isPublic, isSettled, openGuide }: { isPublic: boolean; isSettled: boolean; openGuide: () => void }) {
  const workspace = useWorkspace();
  const { setRightPanelMode } = useAIAction();
  const moveToTrash = useMoveToTrash();
  const pinAction = usePinAction();
  const { isGuest, isOnline, isRefreshing, user } = workspace;
  const { type, document } = file;
  const canEdit = Boolean(document) && !workspace.isReadOnlyFile(document);
  const isOwner = canEdit && isFileCreator(document, user?.id, isGuest);
  const isNotes = type === 'notes';

  const copyPublicLink = async () => {
    if (await copyText(publicLink(type, String(document.uid)))) notify.success('Public link copied');
    else notify.error('The link was not copied', { description: 'Your browser did not allow it.' });
  };

  const trash = () => {
    const uid = String(document.uid ?? document.id);
    void moveToTrash({ type, uid, name: file.name ?? 'Untitled' }, { file: { type, uid, title: file.name ?? 'Untitled', projectId: file.project?.id ?? '' }, next: projectPath(file.project) });
  };

  const pin = document ? pinAction({
    type, uid: String(document.uid ?? document.id), id: document.id, title: file.name ?? 'Untitled', userId: document.user_id ?? document.userId,
    projectId: file.project ? String(file.project.id) : null, projectName: file.project?.name ?? null,
  }) : null;
  const actions: (FileAction | null | false)[] = [
    pin,
    canEdit && { key: 'rename', label: 'Rename', icon: Pencil, disabled: !isOnline, onSelect: workspace.handleHeaderRename },
    (isNotes || type === 'drawings') && { key: 'duplicate', label: canEdit ? 'Duplicate' : 'Duplicate to edit', icon: CopyPlus, disabled: !isOnline, onSelect: workspace.handleDuplicate },
    !isGuest && { key: 'history', label: 'Version history', icon: History, disabled: !isOnline || !isSettled || !document?.uid, onSelect: () => setRightPanelMode('history') },
    { key: 'path', label: 'Copy Path', icon: Copy, onSelect: () => void copyFilePath(type, file.project?.name || 'No Workspace', file.name ?? 'Untitled') },
    isPublic && { key: 'link', label: 'Copy Public Link', icon: Link2, disabled: !isOnline, onSelect: () => void copyPublicLink() },
    !isGuest && { key: 'refresh', label: 'Refresh', icon: RefreshCw, disabled: !isOnline || isRefreshing, onSelect: () => void workspace.refreshActiveDocument() },
    isNotes && canEdit && { key: 'import', label: 'Import', icon: Upload, shortcut: '⇧⌘I', startsGroup: true, disabled: !isOnline, onSelect: workspace.handleImportMarkdown },
    isNotes && { key: 'guide', label: 'Calculation Guide', icon: Calculator, startsGroup: !canEdit, onSelect: openGuide },
    isNotes && { key: 'stats', label: 'Text Stats', icon: BarChart3 },
    isOwner && { key: 'trash', label: 'Move to Trash', icon: Trash2, isDestructive: true, startsGroup: true, disabled: !isOnline, onSelect: trash },
  ];
  const shown = document ? actions.filter((action): action is FileAction => Boolean(action)) : [];
  // The pin changes the sidebar and not the file, so a line sets it apart.
  return { actions: shown.map((action, index) => pin && index === 1 ? { ...action, startsGroup: true } : action), canEdit, isOwner };
}

/** The page of the Project that a file belongs to. */
export const projectPath = (project: OpenFile['project']): string =>
  `/projects/${encodeURIComponent(project ? String(project.uid ?? project.id) : UNASSIGNED_PROJECT)}`;
