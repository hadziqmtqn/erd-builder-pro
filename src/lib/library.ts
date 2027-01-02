import { addDays, format } from 'date-fns';
import type { StorageAmounts } from './usage';

export const LIBRARY_TABS = [
  { value: 'all', label: 'All' }, { value: 'in_use', label: 'In use' }, { value: 'unused', label: 'Unused' }, { value: 'deleted', label: 'Deleted' },
] as const;
export type LibraryTab = (typeof LIBRARY_TABS)[number]['value'];
export const LIBRARY_SORTS = { size: 'Largest first', date: 'Newest first' } as const;
export type LibrarySort = keyof typeof LIBRARY_SORTS;

export interface LibraryFile { type: 'notes' | 'drawings'; uid: string; title: string; is_deleted: boolean }

export interface LibraryItem {
  key: string;
  feature: string;
  mime_type: string;
  bytes: number;
  status: 'in_use' | 'unused' | 'deleted';
  /** The files that use it, as far as the user may open them in this workspace (BUG-225). */
  files: LibraryFile[];
  /** The file that it was added to, when the user may open that one. */
  from: LibraryFile | null;
  uploaded_by_name: string | null;
  is_own: boolean;
  created_at: string;
  deleted_at: string | null;
  can_delete: boolean;
  can_restore: boolean;
  preview_url: string | null;
}

export interface LibraryPage {
  page: number;
  page_size: number;
  total: number;
  counts: { all: number; in_use: number; unused: number; deleted: number; unused_bytes: number };
  can_bulk_delete: boolean;
  storage: StorageAmounts;
  items: LibraryItem[];
}

/** Days that a deleted image can be restored (CLD-010 Q17). */
export const RESTORE_DAYS = 30;
/** The last day to restore something deleted at this moment. */
export const restoreUntil = (deletedAt: string | Date): Date => addDays(new Date(deletedAt), RESTORE_DAYS);
/** "29 Jan 2027": the month is a word, so nobody can read the date in two ways. */
export const dayText = (date: string | Date): string => format(new Date(date), 'd MMM yyyy');
/** "Until 27 Jan" on a deleted image. */
export const untilText = (item: LibraryItem): string => `Until ${format(restoreUntil(item.deleted_at ?? item.created_at), 'd MMM')}`;

/** The type of the file that an image belongs to, for its icon. */
export const typeOfImage = (item: LibraryItem): LibraryFile['type'] => (item.files[0] ?? item.from)?.type ?? (item.feature === 'drawings' ? 'drawings' : 'notes');

/** The file that it was added to, without a name when the user cannot open that file or it is gone. */
export const addedTo = (item: LibraryItem): string => item.from?.title ?? (item.feature === 'drawings' ? 'a drawing' : 'a note');

/** An image has the name of the first file that uses it. One that no file shows says where it came from. */
export const imageName = (item: LibraryItem): string => item.files[0]?.title ?? `From ${addedTo(item)}`;

export const alsoIn = (item: LibraryItem): string => `Also in ${item.files.slice(1).map(file => file.title).join(', ')}`;
export const addedBy = (item: LibraryItem): string => item.is_own ? 'You' : item.uploaded_by_name ?? 'Unknown';

const TYPES: Record<string, string> = { webp: 'WebP', 'svg+xml': 'SVG' };
export const typeText = (mimeType: string): string => {
  const type = mimeType.split('/').pop() ?? '';
  return TYPES[type] ?? type.toUpperCase();
};

/**
 * Why an image cannot be deleted, or null when it can be. Without a name of a file it gives every possible reason, so it
 * does not tell whether a file that the user cannot open uses the image (BUG-225).
 */
export function whyKept(item: LibraryItem): string | null {
  if (item.can_delete) return null;
  if (item.status === 'unused') return `Only ${item.uploaded_by_name ? `${item.uploaded_by_name} or ` : ''}a Manager can delete this image.`;
  if (item.files.length === 0) return 'This image is still in use, so it cannot be deleted. It may be in an older version of a file, in a file that you cannot open from this workspace, or in one that is still being saved.';
  const one = item.files.length === 1;
  if (item.files.every(file => file.is_deleted)) return `To delete this image, delete ${one ? 'that file' : `those ${item.files.length} files`} from the Trash first.`;
  return `To delete this image, remove it from ${one ? 'that file' : `those ${item.files.length} files`} first.`;
}

export const emptyText = (tab: LibraryTab, isSearch: boolean): string => isSearch ? 'No image matches that file or person.' : {
  all: 'No images here.', in_use: 'No image is in use.', unused: 'Every image is in use. Nothing to clean up.', deleted: `Nothing was deleted in the last ${RESTORE_DAYS} days.`,
}[tab];
