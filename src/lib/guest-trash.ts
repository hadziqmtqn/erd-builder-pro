import { DraftType } from '../types';
import { deleteGuestProjectFiles, type GuestFileType } from './guest-files';
import { localPersistence } from './localPersistence';
import { trashKey, type DeleteAnswer, type RestoreAnswer, type TrashItem, type TrashList, type TrashRef, type UndoItem } from './trash';

/**
 * The Trash of a Guest and of the Playground, with the answers that `/api/trash` gives. It reads IndexedDB and not the
 * lists of the page, which are empty after a reload (ERD-012.1).
 */
const FILE_TYPES: GuestFileType[] = ['erd', 'notes', 'flowchart', 'drawings'];
const DRAFT_TYPE = { erd: DraftType.ERD, notes: DraftType.NOTES, drawings: DraftType.DRAWINGS, flowchart: DraftType.FLOWCHART } as const;

interface Stored { type: GuestFileType | 'project'; row: any }
const time = (row: any): number | null => row.deleted_at ? new Date(row.deleted_at).getTime() : null;
/** A Project and the files that go with it get the same moment. */
const wentWith = (file: any, project: any): boolean => Boolean(project?.is_deleted) && String(file.project_id) === String(project.id) && time(file) === time(project);

async function readAll() {
  const [projects, ...lists] = await Promise.all([localPersistence.getAllResources('project'), ...FILE_TYPES.map(type => localPersistence.getAllResources(type))]);
  const files = lists.flatMap((rows, index): Stored[] => rows.map(row => ({ type: FILE_TYPES[index], row })));
  const byKey = new Map([...projects.map((row): Stored => ({ type: 'project', row })), ...files].map(stored => [trashKey({ type: stored.type, id: stored.row.id }), stored]));
  const projectOf = (file: any) => projects.find(project => String(project.id) === String(file.project_id));
  return { projects, files, byKey, projectOf };
}

const put = (row: any, deletedAt: string | null | undefined, isDeleted: boolean) => localPersistence.saveResource({ ...row, is_deleted: isDeleted, deleted_at: deletedAt ?? undefined });

export async function listGuestTrash(): Promise<TrashList> {
  const { projects, files, projectOf } = await readAll();
  const common = (row: any) => ({
    id: row.id, uid: String(row.uid ?? row.id), name: row.name ?? row.title ?? 'Untitled', lock: null, deleted_by: null, deleted_at: row.deleted_at ?? null, deleted_forever_on: null,
  });
  const items: TrashItem[] = [
    ...projects.filter(project => project.is_deleted).map((project): TrashItem => ({
      ...common(project), type: 'project', project_id: null, project_name: null, is_project_in_trash: false,
      files: files.filter(({ row }) => row.is_deleted && wentWith(row, project))
        .map(({ type, row }) => ({ type: type as GuestFileType, id: row.id, uid: String(row.uid ?? row.id), name: row.name ?? row.title ?? 'Untitled', lock: null }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      all_file_count: files.filter(({ row }) => String(row.project_id) === String(project.id)).length,
    })),
    ...files.filter(({ row }) => row.is_deleted && !wentWith(row, projectOf(row))).map(({ type, row }): TrashItem => {
      const project = projectOf(row);
      return { ...common(row), type, project_id: row.project_id ?? null, project_name: project?.name ?? null, is_project_in_trash: Boolean(project?.is_deleted) };
    }),
  ];
  items.sort((a, b) => (time(b) ?? 0) - (time(a) ?? 0) || a.name.localeCompare(b.name));
  return { items, retention_days: 0, listed_at: new Date().toISOString() };
}

export async function restoreGuestItems(items: TrashRef[], withProjects: boolean): Promise<RestoreAnswer> {
  const { files, byKey, projectOf } = await readAll();
  const back = new Map<string, Stored>();
  const take = (stored: Stored) => { back.set(trashKey({ type: stored.type, id: stored.row.id }), stored); };
  const answer: RestoreAnswer = { restored: [], failed: [], undo: [] };
  // Projects first, so a file that is chosen with its Project needs no question.
  for (const item of [...items].sort((a, b) => Number(b.type === 'project') - Number(a.type === 'project'))) {
    const stored = byKey.get(trashKey(item));
    if (!stored?.row.is_deleted) { answer.failed.push({ ...item, reason: 'not_found' }); continue; }
    if (stored.type === 'project') files.filter(({ row }) => row.is_deleted && wentWith(row, stored.row)).forEach(take);
    else {
      const project = projectOf(stored.row);
      if (project?.is_deleted && !back.has(trashKey({ type: 'project', id: project.id }))) {
        if (!withProjects) { answer.failed.push({ ...item, reason: 'project_in_trash' }); continue; }
        take({ type: 'project', row: project });
      }
    }
    take(stored);
    answer.restored.push(item);
  }
  for (const { type, row } of back.values()) {
    await put(row, null, false);
    answer.undo.push({ type, id: row.id, deleted_at: row.deleted_at ?? null });
  }
  return answer;
}

/** The same items go back with the moment they had: all of them, or none when one has changed since. */
export async function undoGuestRestore(items: UndoItem[]): Promise<boolean> {
  const { files, byKey } = await readAll();
  const keys = new Set(items.map(trashKey));
  const rows = items.map(item => byKey.get(trashKey(item))?.row);
  const projects = new Set(items.filter(item => item.type === 'project').map(item => String(item.id)));
  const leavesFile = files.some(({ type, row }) => !row.is_deleted && projects.has(String(row.project_id)) && !keys.has(trashKey({ type, id: row.id })));
  if (leavesFile || rows.some(row => !row || row.is_deleted)) return false;
  for (const [index, { deleted_at }] of items.entries()) await put(rows[index], deleted_at, true);
  return true;
}

export async function deleteGuestItems(items: TrashRef[]): Promise<DeleteAnswer> {
  const { byKey } = await readAll();
  const answer: DeleteAnswer = { deleted: [], failed: [] };
  for (const item of items) {
    const row = byKey.get(trashKey(item))?.row;
    if (!row?.is_deleted) { answer.failed.push({ ...item, reason: 'not_found' }); continue; }
    try {
      if (item.type === 'project') await deleteGuestProjectFiles(row.id);
      await localPersistence.deleteResource(row.id);
      if (item.type !== 'project') await localPersistence.clearDraft(DRAFT_TYPE[item.type as GuestFileType], row.uid ?? row.id);
      answer.deleted.push(item);
    } catch {
      answer.failed.push({ ...item, reason: 'failed' });
    }
  }
  return answer;
}
