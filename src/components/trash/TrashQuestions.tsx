import { Folder, Trash2 } from 'lucide-react';
import ConfirmModal, { type ConfirmItem } from '@/components/ConfirmModal';
import type { Restoring } from '@/hooks/useTrash';
import { countOf, deleteText, trashKey, withProjectText, type TrashItem } from '@/lib/trash';
import { iconOf } from './TrashIcon';

const MOST_LINES = 5;
function linesOf(items: TrashItem[]): ConfirmItem[] {
  const shown = items.length > MOST_LINES ? items.slice(0, MOST_LINES - 1) : items;
  return [
    ...shown.map(item => ({ key: trashKey(item), name: item.name, note: item.type === 'project' ? countOf(item.all_file_count ?? 0, 'file') : item.project_name ?? 'General', icon: iconOf(item.type).icon, iconClass: iconOf(item.type).color })),
    ...(shown.length < items.length ? [{ key: 'more', name: `and ${(items.length - shown.length).toLocaleString('en-US')} more` }] : []),
  ];
}

export interface Deleting { items: TrashItem[]; isAll: boolean }

/** Nothing leaves the Trash for good without this question. */
export function DeleteForeverQuestion({ isOpen, deleting, onDelete, onClose }: {
  isOpen: boolean; deleting: Deleting; onDelete: (deleting: Deleting) => Promise<boolean | string>; onClose: () => void;
}) {
  const { items, isAll } = deleting;
  return (
    <ConfirmModal isOpen={isOpen} icon={Trash2} {...deleteText(items, isAll)} items={items.length > 1 ? linesOf(items) : undefined}
      confirmText={isAll ? 'Empty Trash' : 'Delete forever'} runningText="Deleting…"
      failure={{ title: 'Nothing was deleted', description: 'The server did not answer. Try again.' }}
      onCancel={onClose} onConfirm={async () => {
        const answer = await onDelete(deleting);
        if (answer !== true) return answer;
        onClose();
      }} />
  );
}

/** Files whose Projects are in the Trash too, with everything else that is restored in the same step. */
export interface Asking { items: Restoring[]; projects: string[]; /** Files that stay in the Trash, for one file. */ others: number }

/** A file cannot be back while its Project is in the Trash, so its Project comes back too. */
export function RestoreProjectQuestion({ isOpen, asking, onRestore, onClose }: { isOpen: boolean; asking: Asking; onRestore: (asking: Asking) => Promise<boolean>; onClose: () => void }) {
  const { items, projects, others } = asking;
  const text = items.length === 1 ? withProjectText(items[0].name, projects[0], others)
    : projects.length === 1 ? { title: `Restore the project ${projects[0]} too?`, message: 'Some of these files belong to this project, so the project comes back with them. Its other files stay in Trash.' }
      : { title: `Restore ${projects.length} projects too?`, message: `Some of these files belong to ${projects.join(', ')}, so those projects come back with them. Their other files stay in Trash.` };
  return (
    <ConfirmModal isOpen={isOpen} variant="info" icon={Folder} {...text} confirmText={items.length === 1 ? 'Restore both' : 'Restore all'} runningText="Restoring…"
      failure={{ title: 'Nothing was restored', description: 'The server did not answer. Try again.' }}
      onCancel={onClose} onConfirm={async () => {
        if (!await onRestore(asking)) return false;
        onClose();
      }} />
  );
}
