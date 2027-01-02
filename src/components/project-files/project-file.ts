import { format } from 'date-fns';
import type { FileTypeKey } from '@/lib/file-types';
import type { ListedFile } from '@/lib/listed-file';
import type { ProjectFileRow } from '@/hooks/useProjectFilePage';

/** A file of the Project page. */
export interface ProjectFile extends ListedFile {
  updatedAt?: string;
  createdAt?: string;
  expiresAt?: string | null;
  isPublic: boolean;
  /** "You" for the files of the user. */
  creator: string;
}

/** What a list of files needs to know to show a file and to act on it. */
export interface FileListProps {
  files: readonly ProjectFile[];
  onOpen: (file: ProjectFile) => void;
}

export function toProjectFile(row: ProjectFileRow, { userId, projectName }: { userId: string | undefined; projectName: string | null }): ProjectFile {
  // A DB Client belongs to this computer, so its row names nobody.
  const isOwn = row.type === 'db-client' || (row.user_id != null && String(row.user_id) === String(userId));
  return {
    type: row.type, id: row.id, uid: String(row.uid ?? row.id), title: row.title || row.name || 'Untitled',
    userId: row.user_id ?? null, projectId: row.project_id == null ? null : String(row.project_id), projectName,
    updatedAt: row.updated_at ?? row.created_at, createdAt: row.created_at, expiresAt: row.expiry_date, isPublic: Boolean(row.is_public),
    creator: isOwn ? 'You' : row.user?.name || row.user?.email || 'Unknown',
  };
}

export const calendarDate = (value?: string | null): string => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? format(date, 'd MMM yyyy') : '';
};

/** "updated yesterday": a time inside a sentence starts with a small letter; a date or a number stays as it is. */
export const timeInSentence = (time: string): string => /^(Just now|Yesterday)$/.test(time) ? time.toLowerCase() : time;

/** What the files of a type are called in a sentence. */
export const FILES_OF_TYPE: Record<FileTypeKey | 'all', { one: string; many: string }> = {
  all: { one: 'file', many: 'files' }, notes: { one: 'note', many: 'notes' }, erd: { one: 'ERD', many: 'ERDs' },
  flowchart: { one: 'flowchart', many: 'flowcharts' }, drawings: { one: 'drawing', many: 'drawings' }, 'db-client': { one: 'DB Client', many: 'DB Client' },
};
