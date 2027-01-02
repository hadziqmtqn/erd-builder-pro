import type { WorkspaceContextValue } from '@/providers/WorkspaceContext';
import { createdPaneFile, createInFilePane, type PaneFile } from './file-panes';

type Creators = Pick<WorkspaceContextValue, 'handleSidebarNoteCreate' | 'handleSidebarDiagramCreate' | 'handleSidebarFlowchartCreate' | 'handleSidebarDrawingCreate'>;

/** Creates a file and opens it, or in split view asks first which of the two open files it takes the place of. */
export function createFile(creators: Creators, type: PaneFile['type'], title: string, projectId: string | number | null): Promise<unknown> {
  const create: (title: string, projectId: string | number | null, options: { silent: boolean }) => Promise<any> = {
    notes: creators.handleSidebarNoteCreate,
    erd: creators.handleSidebarDiagramCreate,
    flowchart: creators.handleSidebarFlowchartCreate,
    drawings: creators.handleSidebarDrawingCreate,
  }[type];
  return createInFilePane(projectId, options => create(title, projectId, options), record => createdPaneFile(type, record, projectId ?? ''));
}
