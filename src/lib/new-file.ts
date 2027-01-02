import type { WorkspaceContextValue } from '@/providers/WorkspaceContext';
import { createdPaneFile, createInFilePane, paneUrl, type PaneFile } from './file-panes';

type Creators = Pick<WorkspaceContextValue, 'handleSidebarNoteCreate' | 'handleSidebarDiagramCreate' | 'handleSidebarFlowchartCreate' | 'handleSidebarDrawingCreate'>;

/**
 * Creates a file and opens it, or in split view asks first which of the two open files it takes the place of. Split view
 * holds the files of one Project (`openProjectId`), so a file for another one opens as a page of its own with `navigate`:
 * the pane in use would load it under the name of the file it shows.
 */
export async function createFile(creators: Creators, type: PaneFile['type'], title: string, projectId: string | number | null, openProjectId: string | null, navigate: (url: string) => void): Promise<unknown> {
  const create: (title: string, projectId: string | number | null, options: { silent: boolean }) => Promise<any> = {
    notes: creators.handleSidebarNoteCreate,
    erd: creators.handleSidebarDiagramCreate,
    flowchart: creators.handleSidebarFlowchartCreate,
    drawings: creators.handleSidebarDrawingCreate,
  }[type];
  if (openProjectId !== null && openProjectId !== String(projectId)) {
    const record = await create(title, projectId, { silent: true });
    const file = createdPaneFile(type, record, projectId ?? '');
    if (file) navigate(paneUrl(file));
    return record;
  }
  return createInFilePane(projectId, options => create(title, projectId, options), record => createdPaneFile(type, record, projectId ?? ''));
}
