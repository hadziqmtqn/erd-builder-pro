import React, { Suspense, useEffect, useRef } from 'react';
import { useWorkspace } from '@/providers/WorkspaceProvider';
import { useOutletContext, useParams } from 'react-router-dom';
import type { TeamsState } from '@/hooks/useTeams';
import type { CommentFileRef } from '@/lib/fileComments';
import { NoteSkeleton } from '@/components/OpeningFile';
import { knownFile } from '@/lib/known-files';
import { FileLoadFailed, FileNotFound } from '@/components/FileLoadFailed';
import { useLoadLatestRequests } from '@/hooks/useReplaceActiveDocument';
import { DraftType } from '@/types';

const NotesView = React.lazy(() => import('@/components/views/NotesView').then(m => ({ default: m.NotesView })));

export function NoteEditorRoute() {
  const ctx = useWorkspace();
  const teamState = useOutletContext<TeamsState>();
  const { id } = useParams<{ id: string }>();

  const {
    activeNote, activeNoteUid, saveNote, handleNoteChange, deleteNote,
    isPublicView, isLoading, isNoteItemLoading, noteLoadFailure, handleNoteSelect,
  } = ctx;

  useLoadLatestRequests(DraftType.NOTES, activeNote, ctx.replaceActiveDocument);

  // Safety net: URL has id but context hasn't synced yet
  const processedUrlRef = useRef(false);
  useEffect(() => {
    if (isPublicView || !id) return;
    if (processedUrlRef.current) return;
    if (activeNoteUid === id) {
      processedUrlRef.current = true;
      return;
    }
    if (!activeNoteUid) {
      processedUrlRef.current = true;
      handleNoteSelect(id);
    }
  }, [id, activeNoteUid, isPublicView, handleNoteSelect]);

  const noteProjectId = activeNote?.project_id ?? activeNote?.projectId;
  const noteProject = ctx.projects.find((project: any) => String(project.id) === String(noteProjectId));
  const noteProjectTeamId = noteProject?.team_id ?? noteProject?.teamId;
  const commentFile: CommentFileRef | null = !isPublicView && !ctx.isGuest && ctx.getFileAccessRole(activeNote) !== 'viewer' && noteProjectTeamId && teamState?.activeTeamId
    && String(noteProjectTeamId) === String(teamState.activeTeamId) && activeNote?.uid
    ? { projectId: String(noteProjectId), teamId: String(teamState.activeTeamId), featureType: 'note', fileId: String(activeNote.uid) }
    : null;

  if (!isPublicView && !activeNoteUid) {
    if (id && (!processedUrlRef.current || isNoteItemLoading)) {
      return <NoteSkeleton name={knownFile('notes', id ?? '')?.title} />;
    }
    if (id && noteLoadFailure?.uid === id) {
      return <FileLoadFailed kind="note" reason={noteLoadFailure.reason} onRetry={() => void handleNoteSelect(id)} />;
    }
    return (
      <div className="flex-1 flex flex-col items-center justify-center">
        <p className="text-sm font-medium text-muted-foreground">Select a note to view</p>
      </div>
    );
  }

  if (!activeNote && !isNoteItemLoading) {
    return <FileNotFound kind="note" />;
  }

  if (!activeNote) {
    return <NoteSkeleton name={knownFile('notes', id ?? '')?.title} />;
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Suspense fallback={<NoteSkeleton name={knownFile('notes', id ?? '')?.title} />}>
      <NotesView
        isLoading={isNoteItemLoading}
        activeNoteUid={isPublicView ? null : activeNoteUid}
        activeNote={activeNote}
        saveNote={saveNote}
        handleNoteChange={handleNoteChange}
        deleteNote={deleteNote}
        isReadOnly={isPublicView || ctx.isReadOnlyFile(activeNote)}
        commentFile={commentFile}
      />
    </Suspense>
    </div>
  );
}
