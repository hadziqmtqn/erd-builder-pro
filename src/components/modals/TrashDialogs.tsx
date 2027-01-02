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
