import type { PaneFile } from '@/lib/file-panes';
import type { TabFile } from '@/lib/file-tabs';

export type TabFileType = PaneFile['type'] | 'db-client';
export type NewFileType = PaneFile['type'];

export interface ProjectTab extends TabFile {
  type: TabFileType;
  uid: string;
  title: string;
  /** The file as a pane; null for a DB Client, which has no split view (ERD-007.4). */
  pane: PaneFile | null;
}

export const FILE_KIND: Record<TabFileType, string> = {
  erd: 'ERD Builder', notes: 'Note', flowchart: 'Flowchart', drawings: 'Drawing', 'db-client': 'DB Client',
};
export const NEW_FILE_TYPES: readonly NewFileType[] = ['erd', 'notes', 'flowchart', 'drawings'];
/** A new file opens at once. Its name is changed afterwards, by a double click on its tab. */
export const NEW_FILE_NAME: Record<NewFileType, string> = {
  erd: 'Untitled ERD', notes: 'Untitled note', flowchart: 'Untitled flowchart', drawings: 'Untitled drawing',
};
