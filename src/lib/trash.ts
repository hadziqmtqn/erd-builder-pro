import { differenceInCalendarDays, differenceInMinutes, format } from 'date-fns';
import { FILE_KIND } from '@/components/file-tabs/types';
import type { FileTypeKey } from './file-types';
import { dayText } from './library';

export type TrashType = FileTypeKey | 'project';
/** Why an item that the user sees is not theirs to restore or delete. The server decides it, and checks it again. */
export type TrashLock = 'creator' | 'view_only' | 'member_files';

/** `id` is a number on the server and a text in the browser of a Guest. */
export interface TrashRef { type: TrashType; id: number | string }
export interface TrashFile extends TrashRef { type: FileTypeKey; uid: string; name: string; lock: TrashLock | null }
export interface TrashItem extends TrashRef {
  uid: string;
  name: string;
  lock: TrashLock | null;
  /** Only in a Team. */
  deleted_by: string | null;
  deleted_at: string | null;
  deleted_forever_on: string | null;
  project_id: number | string | null;
  project_name: string | null;
  /** It was deleted before its Project was, and the Project is in the Trash too. */
  is_project_in_trash: boolean;
  /** Only for a Project: the files that were deleted with it. They are no items of their own. */
  files?: TrashFile[];
  /** Only for a Project: every file in it, also those deleted before it. */
  all_file_count?: number;
}
/** `retention_days` 0 means that nothing is deleted without the user. */
export interface TrashList { items: TrashItem[]; retention_days: number; listed_at: string }

export interface TrashFailure extends TrashRef { reason: 'not_found' | 'project_in_trash' | 'refused' | 'failed'; message?: string }
export type UndoItem = TrashRef & { deleted_at: string | null };
export interface RestoreAnswer { restored: TrashRef[]; failed: TrashFailure[]; undo: UndoItem[] }
export interface DeleteAnswer { deleted: TrashRef[]; failed: TrashFailure[] }

export const trashKey = ({ type, id }: TrashRef): string => `${type}:${id}`;
export const countOf = (count: number, what: string): string => `${count.toLocaleString('en-US')} ${what}${count === 1 ? '' : 's'}`;

const TYPE_LABELS: Record<TrashType, string> = { project: 'Projects', erd: 'ERD Builder', notes: 'Notes', flowchart: 'Flowcharts', drawings: 'Drawings', 'db-client': 'DB Client' };
export type TrashFilter = TrashType | 'all';
export const filterLabel = (filter: TrashFilter): string => filter === 'all' ? 'All types' : TYPE_LABELS[filter];
/** Only the types that are there, also inside a Project. */
export const filtersIn = (items: TrashItem[]): TrashFilter[] =>
  ['all', ...(Object.keys(TYPE_LABELS) as TrashType[]).filter(type => items.some(item => item.type === type || item.files?.some(file => file.type === type)))];

/** `files` are the ones to show when it is unfolded. `isInside` says that only those fit, so it unfolds by itself. */
export interface TrashRow { item: TrashItem; files: TrashFile[]; isInside: boolean }

/** What fits the search and the type. A file inside a Project is found too, and shown in its Project. */
export function findInTrash(items: TrashItem[], search: string, filter: TrashFilter): TrashRow[] {
  const query = search.trim().toLowerCase();
  const fits = (entry: { type: TrashType; name: string }) => (filter === 'all' || entry.type === filter) && (!query || entry.name.toLowerCase().includes(query));
  return items.flatMap((item): TrashRow[] => {
    const files = item.files ?? [];
    if (fits(item)) return [{ item, files, isInside: false }];
    const found = files.filter(fits);
    return found.length ? [{ item, files: found, isInside: true }] : [];
  });
}

/** "Today, 09:12", "Yesterday, 17:30", and before that the date. */
export function deletedText(value: string | null, now = new Date()): string {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  if (differenceInMinutes(now, date) < 1) return 'Just now';
  const days = differenceInCalendarDays(now, date);
  return days <= 0 ? `Today, ${format(date, 'HH:mm')}` : days === 1 ? `Yesterday, ${format(date, 'HH:mm')}` : dayText(date);
}

/** The second line of a name: where it was, or for a Project what is in it. */
export const placeText = (item: TrashItem): string => item.type === 'project' ? `Project, ${countOf(item.files?.length ?? 0, 'file')}` : item.project_name ?? 'General';
export const kindText = (file: TrashFile): string => FILE_KIND[file.type];

export const countText = (count: number, days: number): string => count === 0 ? ''
  : `${countOf(count, 'item')}. ${days > 0 ? `Each one is deleted forever after ${countOf(days, 'day')}.` : 'They stay here until you delete them forever.'}`;
export const emptyText = (days: number): string => days > 0
  ? `Files and projects you delete wait here for ${countOf(days, 'day')}, then they are deleted forever.`
  : 'Files and projects you delete wait here until you delete them forever.';

/** The label of an item without buttons, and the whole sentence behind it. */
export function lockText({ lock, deleted_by }: { lock: TrashLock | null; deleted_by?: string | null }): { label: string; title: string } {
  if (lock === 'view_only') return { label: 'View only', title: 'A Manager limited your access to this project, so you cannot restore or delete this' };
  if (lock === 'member_files') return { label: 'Has files of others', title: 'This project has files of other members in it, so it cannot be restored or deleted' };
  const name = deleted_by || 'Its creator';
  return { label: `${name} only`, title: `Only ${name} can restore or delete this` };
}

/** The question before something is deleted for good. The database of a DB Client is never touched. */
export function deleteText(items: TrashItem[], isAll: boolean): { title: string; message: string } {
  const one = items.length === 1 ? items[0] : null;
  const files = one?.all_file_count ?? one?.files?.length ?? 0;
  const its = files === 0 ? 'It has no files. ' : files === 1 ? 'Its file is deleted too, with its comments and versions. ' : `Its ${files.toLocaleString('en-US')} files are deleted too, with their comments and versions. `;
  const message = one?.type === 'db-client' ? 'Only this file is deleted. The database it opens stays as it is.'
    : one?.type === 'project' ? `${its}This cannot be undone.`
      : one ? 'Its comments and versions are deleted too. This cannot be undone.'
        : `Their comments and versions are deleted too. This cannot be undone.${hasDbClient(items) ? ' Databases stay as they are.' : ''}`;
  return {
    title: isAll ? 'Empty Trash?' : one ? `Delete ${one.name} forever?` : `Delete ${countOf(items.length, 'item')} forever?`,
    message: isAll ? `${countOf(items.length, 'item')} ${one ? 'is' : 'are'} deleted forever. ${message}` : message,
  };
}
const hasDbClient = (items: TrashItem[]) => items.some(item => item.type === 'db-client' || item.files?.some(file => file.type === 'db-client'));

/** The question before a file brings its Project back. `files` is how many others stay in the Trash. */
export function withProjectText(name: string, project: string, files: number): { title: string; message: string } {
  const rest = files === 0 ? '' : files === 1 ? ' The other file stays in Trash.' : ` The other ${files.toLocaleString('en-US')} files stay in Trash.`;
  return { title: `Restore the project ${project} too?`, message: `${name} belongs to this project, so the project comes back with it.${rest}` };
}
