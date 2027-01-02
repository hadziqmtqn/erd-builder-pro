import React, { Suspense, useEffect, useMemo, useRef } from 'react';
import { useWorkspace } from '@/providers/WorkspaceProvider';
import { useOutletContext, useParams } from 'react-router-dom';
import { OpeningFile } from '@/components/OpeningFile';
import { knownFile } from '@/lib/known-files';
import { FileLoadFailed, FileNotFound } from '@/components/FileLoadFailed';
import { FileCommentMarkersProvider, type FileCommentMarkerConfig } from '@/components/diagram/FileCommentMarkers';
import type { TeamsState } from '@/hooks/useTeams';
import { DRAWING_COMMENTS_ENABLED } from '@/lib/fileComments';

const DrawingsView = React.lazy(() => import('@/components/views/DrawingsView').then(m => ({ default: m.DrawingsView })));

export function DrawingEditorRoute() {
  const ctx = useWorkspace();
  const teamState = useOutletContext<TeamsState>();
  const { id } = useParams<{ id: string }>();

  const {
    activeDrawing, activeDrawingId, handleDrawingChange, deleteDrawing,
    isPublicView, isLoading, isDrawingItemLoading, drawingLoadFailure, handleDrawingSelect,
  } = ctx;
  const drawingProjectId = activeDrawing?.project_id ?? activeDrawing?.projectId;
  const drawingFileId = activeDrawing?.uid ?? activeDrawingId;
  const drawingProject = ctx.projects.find((project: any) => String(project.id) === String(drawingProjectId));
  const drawingProjectTeamId = drawingProject?.team_id ?? drawingProject?.teamId;
  const commentsEnabled = DRAWING_COMMENTS_ENABLED && Boolean(!isPublicView && !ctx.isGuest && ctx.getFileAccessRole(activeDrawing) !== 'viewer' && drawingProjectTeamId && teamState.activeTeamId
    && String(drawingProjectTeamId) === String(teamState.activeTeamId));
  const commentMarkers = useMemo<FileCommentMarkerConfig | null>(() => (
    commentsEnabled && drawingProjectId != null && drawingProjectTeamId && ctx.user?.id && drawingFileId != null
      ? {
          projectId: String(drawingProjectId),
          teamId: String(drawingProjectTeamId),
          fileId: String(drawingFileId),
          featureType: 'drawing',
        }
      : null
  ), [commentsEnabled, ctx.user?.id, drawingFileId, drawingProjectId, drawingProjectTeamId]);

  // Safety net: URL has id but context hasn't synced yet
  const processedUrlRef = useRef(false);
  useEffect(() => {
    if (isPublicView || !id) return;
    if (processedUrlRef.current) return;
    if (String(activeDrawingId) === id) {
      processedUrlRef.current = true;
      return;
    }
    if (!activeDrawingId) {
      processedUrlRef.current = true;
      handleDrawingSelect(id);
    }
  }, [id, activeDrawingId, isPublicView, handleDrawingSelect]);

  if (!isPublicView && !activeDrawingId) {
    if (id && (!processedUrlRef.current || isDrawingItemLoading)) {
      return <OpeningFile name={knownFile('drawings', id ?? '')?.title} />;
    }
    if (id && drawingLoadFailure?.uid === id) {
      return <FileLoadFailed kind="drawing" reason={drawingLoadFailure.reason} onRetry={() => void handleDrawingSelect(id)} />;
    }
    return (
      <div className="flex-1 flex flex-col items-center justify-center">
        <p className="text-sm font-medium text-muted-foreground">Select a drawing to view</p>
      </div>
    );
  }

  if (!activeDrawing && !isDrawingItemLoading) return <FileNotFound kind="drawing" />;

  if (!activeDrawing) {
    return <OpeningFile name={knownFile('drawings', id ?? '')?.title} />;
  }

  const drawingView = (
    <DrawingsView
      isLoading={isDrawingItemLoading}
      activeDrawingId={isPublicView ? null : activeDrawingId}
      activeDrawing={activeDrawing}
      handleDrawingChange={handleDrawingChange}
      deleteDrawing={deleteDrawing}
      isReadOnly={isPublicView || ctx.isReadOnlyFile(activeDrawing)}
      commentsEnabled={commentsEnabled}
    />
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Suspense fallback={<OpeningFile name={knownFile('drawings', id ?? '')?.title} />}>
      {commentMarkers
        ? <FileCommentMarkersProvider key={[commentMarkers.projectId, commentMarkers.teamId, commentMarkers.featureType, commentMarkers.fileId].join(':')} config={commentMarkers}>{drawingView}</FileCommentMarkersProvider>
        : drawingView}
    </Suspense>
    </div>
  );
}
