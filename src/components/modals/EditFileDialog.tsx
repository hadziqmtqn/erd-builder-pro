import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { reportFileEdit } from '@/lib/file-edits';
import { isFileCreator } from '@/lib/fileOwnership';
import { findFilePane } from '@/lib/file-panes';
import type { ListedFile } from '@/lib/listed-file';
import { useWorkspace, type WorkspaceContextValue } from '@/providers/WorkspaceContext';
import { RenameDocumentDialog } from './RenameDocumentDialog';

async function renameDbClient(uid: string, name: string): Promise<void> {
  const response = await apiFetch(`/api/db-clients/${encodeURIComponent(uid)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
  if (!response.ok) throw new Error('Failed to rename DB Client');
}

/** Renames a file that a list shows, or moves it to another Project. */
export function EditFileDialog({ file, onClose }: { file: ListedFile | null; onClose: () => void }) {
  const workspace = useWorkspace();
  const [name, setName] = useState('');
  const [projectId, setProjectId] = useState('none');
  useEffect(() => { if (file) setName(file.title); }, [file]);
  const document = file && { id: file.id ?? file.uid, uid: file.uid, title: file.title, project_id: file.projectId, user_id: file.userId };
  // A file in a pane is changed there: another workspace would leave the old name in the pane, and its next save would
  // write that name back.
  const at = (): WorkspaceContextValue => (file && findFilePane(file)?.workspace) ?? workspace;
  return (
    <RenameDocumentDialog isOpen={file !== null} onOpenChange={isOpen => { if (!isOpen) onClose(); }} view={file?.type ?? 'notes'} activeDocument={document}
      canMoveProject={document !== null && isFileCreator(document, workspace.user?.id, workspace.isGuest)}
      newName={name} setNewName={setName} projects={workspace.projects} requireProject selectedProjectId={projectId} setSelectedProjectId={setProjectId}
      updateDiagram={(...args) => at().updateDiagram(...args)} updateNote={(...args) => at().updateNote(...args)}
      updateDrawing={(...args) => at().updateDrawing(...args)} updateFlowchart={(...args) => at().updateFlowchart(...args)} updateDbClient={renameDbClient}
      onMoveDiagramToProject={(...args) => at().moveDiagramToProject(...args)} onMoveNoteToProject={(...args) => at().moveNoteToProject(...args)}
      onMoveDrawingToProject={(...args) => at().moveDrawingToProject(...args)} onMoveFlowchartToProject={(...args) => at().moveFlowchartToProject(...args)}
      onRenameSuccess={async () => reportFileEdit()} />
  );
}
