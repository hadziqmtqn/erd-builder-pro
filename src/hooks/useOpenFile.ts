import { useWorkspace } from '@/providers/WorkspaceContext';
import { knownFile } from '@/lib/known-files';
import type { PaneFile } from '@/lib/file-panes';
import type { FileLoadFailure } from '@/lib/file-load';

/** The file that a page or a pane was asked to open; the rest is a guess that holds until it is loaded. */
export interface FileTarget { type: PaneFile['type']; uid: string; title?: string; projectId?: string | null }

export interface OpenFile {
  type: PaneFile['type'];
  uid: string;
  /** Every identifier that its draft can have. */
  ids: (string | number)[];
  /** Undefined until it is loaded, or when it could not be loaded. */
  document: any;
  /** Undefined while nothing on this page knows the name yet. */
  name: string | undefined;
  project: { id: string; uid?: string; name: string; team_id?: unknown; teamId?: unknown; access_role?: string } | undefined;
  /** Undefined while it is not known yet. */
  projectName: string | undefined;
  failure: FileLoadFailure | null;
  isLoading: boolean;
}

/** What this workspace knows about the file it shows, also while it is still loading or could not be loaded. */
export function useOpenFile(target: FileTarget): OpenFile {
  const workspace = useWorkspace();
  const { type, uid } = target;
  const [active, isItemLoading, failure] = ({
    notes: [workspace.activeNote, workspace.isNoteItemLoading, workspace.noteLoadFailure],
    erd: [workspace.activeDiagram, workspace.isERDItemLoading, workspace.diagramLoadFailure],
    flowchart: [workspace.activeFlowchart, workspace.isFlowchartItemLoading, workspace.flowchartLoadFailure],
    drawings: [workspace.activeDrawing, workspace.isDrawingItemLoading, workspace.drawingLoadFailure],
  } as const)[type];
  // The file before it can stay active for a moment.
  const document = active && [active.uid, active.id].some(id => id != null && String(id) === uid) ? active : undefined;
  const known = knownFile(type, uid);
  const projectId = document?.project_id ?? document?.projectId ?? known?.projectId ?? target.projectId;
  const project = workspace.projects.find((candidate: any) => String(candidate.id) === String(projectId));
  const hasFailed = Boolean(failure) && !document;
  return {
    type, uid,
    ids: document ? [document.uid, document.id].filter(id => id != null) : [uid],
    document,
    name: document?.title || document?.name || known?.title || target.title,
    project: project ? { ...project, id: String(project.id) } : undefined,
    projectName: project?.name ?? (document && projectId == null ? 'Unassigned' : undefined),
    failure: hasFailed ? failure : null,
    isLoading: !hasFailed && (!document || Boolean(isItemLoading)),
  };
}
