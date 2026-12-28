import type { WorkspaceContextValue } from '@/providers/WorkspaceContext';
import { UnsavedChangesError } from './failed-saves';
import { assertNoCommentDraft, assertNoPendingReview, NOTE_PANE_SNAPSHOT } from './file-panes';
import { flushFileChanges } from './workspace-save';

export async function flushPaneFile(workspace: WorkspaceContextValue, container: ParentNode = document) {
  assertNoCommentDraft(container);
  assertNoPendingReview(container);
  const { view, activeNote, activeDiagram, activeFlowchart, activeDrawing } = workspace;
  const file = view === 'notes' ? activeNote : view === 'erd' ? activeDiagram : view === 'flowchart' ? activeFlowchart : activeDrawing;
  let capturedNote = false;
  if (view === 'notes' && activeNote && !workspace.isReadOnlyFile(activeNote)) {
    const snapshot = { uid: String(activeNote.uid ?? activeNote.id), content: null as string | null };
    window.dispatchEvent(new CustomEvent(NOTE_PANE_SNAPSHOT, { detail: snapshot }));
    if (snapshot.content !== null) {
      capturedNote = true;
      workspace.cancelPendingNoteSaves();
      // While a save fails, the text on screen can be the one that is not stored.
      const isUnsaved = snapshot.content !== activeNote.content || workspace.isLocalSaving;
      if (isUnsaved && !await workspace.saveNote({ ...activeNote, content: snapshot.content })) throw new UnsavedChangesError();
      workspace.setIsLocalSaving(false);
    }
  }
  // The shell snapshot may predate Tiptap's pending keystroke.
  await flushFileChanges(capturedNote ? async () => {} : workspace.flushPendingSaves, workspace.syncDrafts, { type: view, id: file?.id, uid: file?.uid });
}
