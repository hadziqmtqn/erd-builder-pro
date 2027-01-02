import { Trash2 } from 'lucide-react';
import ConfirmModal from '@/components/ConfirmModal';
import { named, notify } from '@/lib/notify';

interface TrashProject { id: number | string; name: string; files_count?: number; team_id?: unknown; teamId?: unknown }

/** A Project goes to the Trash with everything in it, and its Team notices, so this one asks first. One file does not: see `useMoveToTrash`. */
export function MoveProjectToTrashDialog({ project, onMove, onClose }: {
  project: TrashProject | null;
  /** True when it moved, else the reason that it did not. */
  onMove: (id: number | string) => Promise<true | string>;
  onClose: () => void;
}) {
  const count = Number(project?.files_count) || 0;
  const files = count > 1 ? `Its ${count} files move with it.` : count === 1 ? 'Its file moves with it.' : 'Its files move with it.';
  const who = project?.team_id ?? project?.teamId ? 'Your team' : 'You';
  return (
    <ConfirmModal isOpen={project !== null} icon={Trash2} title={`Move ${project?.name ?? 'this project'} to Trash?`}
      message={`${files} ${who} cannot open them until you restore the project from Trash.`}
      confirmText="Move to Trash" runningText="Moving…" failure={{ title: 'The project was not moved', description: 'The server did not answer. Try again.' }}
      onCancel={onClose} onConfirm={async () => {
        if (!project) return false;
        const result = await onMove(project.id);
        if (result !== true) return result;
        onClose();
        notify.success(named(project.name, 'moved to Trash'));
      }} />
  );
}

const KIND: Record<string, string> = { erd: 'this ERD', notes: 'this note', drawings: 'this drawing', flowchart: 'this flowchart', 'db-client': 'this DB Client', project: 'this project' };

/** Only the Trash deletes forever. */
export function DeleteForeverDialog({ item, isOpen, isGuest, onDelete, onClose }: {
  item: { type?: string; name?: string } | null;
  isOpen: boolean;
  isGuest: boolean;
  /** True when it is gone, else the reason that it is not. */
  onDelete: () => Promise<boolean | string>;
  onClose: () => void;
}) {
  const name = item?.name ?? KIND[item?.type ?? ''] ?? 'this file';
  // A Guest file never reached a server.
  const where = isGuest ? 'this browser' : 'this server';
  return (
    <ConfirmModal isOpen={isOpen} icon={Trash2} title={`Delete ${name} forever?`}
      message={item?.type === 'project'
        ? `The project and every note, ERD, drawing and flowchart in it are removed from ${where} and cannot be restored.`
        : `It is removed from ${where} and cannot be restored.`}
      confirmText="Delete forever" runningText="Deleting…"
      failure={{ title: 'Nothing was deleted', description: 'The server did not answer. Check that it is running, then try again.' }}
      onCancel={onClose} onConfirm={async () => {
        const result = await onDelete();
        if (result !== true) return result;
        onClose();
        notify.success(item?.name ? named(item.name, 'deleted forever') : 'Deleted forever');
      }} />
  );
}
