import { useNavigate } from 'react-router-dom';
import { useFilePanes } from '@/contexts/FilePanesContext';
import { useWorkspace } from '@/providers/WorkspaceContext';
import { paneUrl, type PaneFile } from '@/lib/file-panes';
import type { FileTypeKey } from '@/lib/file-types';
import { savedBeforeLeaving } from '@/lib/failed-saves';
import { named, notify } from '@/lib/notify';
import { restoreFile } from '@/lib/restore-file';
import { markTrashed } from '@/lib/trashed-files';
import { useDbClients } from './useDbClients';

export interface TrashedFile { type: FileTypeKey; uid: string; name: string }

/**
 * Moves a file to the Trash at once: Undo in the message brings it back with everything it had, so there is no question
 * first. `open` is the file row's own file: it closes, and Undo opens it again when the user is still on the page that
 * took its place.
 */
export function useMoveToTrash() {
  const workspace = useWorkspace();
  const { deleteDbClient } = useDbClients();
  const panes = useFilePanes();
  const navigate = useNavigate();

  return async function moveToTrash({ type, uid, name }: TrashedFile, open?: { file: PaneFile; next: string }): Promise<void> {
    const remove = {
      notes: workspace.deleteNote, erd: workspace.deleteDiagram, flowchart: workspace.deleteFlowchart, drawings: workspace.deleteDrawing, 'db-client': deleteDbClient,
    }[type] as (id: string) => Promise<boolean | void>;
    const key = `${type}:${uid}`;

    // Undo has to bring back the last edit too, so the file stays when the browser cannot store it; its row says so. Any
    // other problem does not keep it.
    if (open && !await savedBeforeLeaving(workspace.flushPendingSaves).catch(() => workspace.failedSaves.size === 0)) return;
    if (!await remove(uid).catch(() => false)) {
      notify.error(named(name, 'was not moved to Trash'), { id: `trash:${key}`, description: 'The server did not answer. Your file is safe.', action: { label: 'Try again', onClick: () => void moveToTrash({ type, uid, name }, open) } });
      return;
    }
    markTrashed(key, true);
    void workspace.fetchTrash();
    const isSplit = Boolean(panes && panes.files.length > 1);
    if (open && isSplit) panes!.close(open.file);
    else if (open) navigate(open.next, { replace: true });

    const undo = async () => {
      if (!await restoreFile(type, uid, workspace.isGuest)) {
        notify.error(named(name, 'was not restored'), { id: `trash:${key}`, description: 'It is still in the Trash.', action: { label: 'Try again', onClick: () => void undo() } });
        return;
      }
      markTrashed(key, false);
      void workspace.fetchTrash();
      if (open && !isSplit && window.location.pathname === open.next) navigate(paneUrl(open.file), { replace: true });
    };
    notify.success(named(name, 'moved to Trash'), { id: `trash:${key}`, action: { label: 'Undo', onClick: () => void undo() } });
  };
}
