import { copyText } from './clipboard';
import type { FileTypeKey } from './file-types';
import { notify } from './notify';

/** A file in a list, such as the Project page or the pinned files in the sidebar. */
export interface ListedFile {
  type: FileTypeKey;
  uid: string;
  title: string;
  /** The number of the file. Not known for a moment after it was pinned from a tab. */
  id?: number | string;
  /** Who made it, as far as it is known here. */
  userId?: string | null;
  projectId: string | null;
  projectName: string | null;
}
export const fileKey = (file: { type: FileTypeKey; uid: string }): string => `${file.type}:${file.uid}`;

/** The page of a file. */
export const FILE_ROUTES: Record<FileTypeKey, string> = {
  notes: '/notes', erd: '/diagrams', flowchart: '/flowcharts', 'db-client': '/db-client', drawings: '/drawings',
};
export const filePath = (file: { type: FileTypeKey; uid: string }): string => `${FILE_ROUTES[file.type]}/${encodeURIComponent(file.uid)}`;

/** What a group of files of one type is called, such as on a tab of the Project page. */
export const FILE_GROUP: Record<FileTypeKey, string> = {
  notes: 'Notes', erd: 'ERD Builder', flowchart: 'Flowcharts', 'db-client': 'DB Client', drawings: 'Drawings',
};

/** Copies "Notes > Shop > Needs". */
export async function copyFilePath(type: FileTypeKey, projectName: string, name: string): Promise<void> {
  if (await copyText(`${FILE_GROUP[type]} > ${projectName} > ${name}`)) notify.success('File path copied');
  else notify.error('The path was not copied', { description: 'Your browser did not allow it.' });
}
