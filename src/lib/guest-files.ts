/**
 * Guest files live only in IndexedDB. The in-memory lists hold what was created or opened since the page loaded, so
 * after a reload they are empty and anything that looks a Guest file up has to read it here (ERD-012.1).
 */
import { DraftType } from '../types';
import { nameRank } from '../../shared/name-match';
import { localPersistence } from './localPersistence';

export type GuestFileType = 'erd' | 'notes' | 'drawings' | 'flowchart';

/** The plural keys the Dashboard and `/api/projects/:id/summary` use. */
const SUMMARY_KEY = { erd: 'diagrams', notes: 'notes', drawings: 'drawings', flowchart: 'flowcharts' } as const;
const DRAFT_TYPE = {
  erd: DraftType.ERD, notes: DraftType.NOTES, drawings: DraftType.DRAWINGS, flowchart: DraftType.FLOWCHART,
} as const;
const FILE_TYPES = Object.keys(SUMMARY_KEY) as GuestFileType[];
const RECENT_LIMIT = 10;
/** As many as `/api/search` gives: a few of everything, or a list of one type. */
const SEARCH_LIMIT = { files: 6, projects: 5, oneType: 20 } as const;

export type GuestProjectSummary = Record<(typeof SUMMARY_KEY)[GuestFileType], number>;

/** A Guest file by its `id`, which is the IndexedDB key, or by the `uid` that links carry. */
export async function findGuestFile(type: GuestFileType, id: string | number): Promise<any | null> {
  const direct = await localPersistence.getResource(id);
  if (direct) return direct;
  const files = await localPersistence.getAllResources(type);
  return files.find((file) => String(file.uid) === String(id) || String(file.id) === String(id)) ?? null;
}

/** The Guest files of one Project, or of no Project, outside the Trash. */
export async function listGuestProjectFiles(type: GuestFileType, projectId: string | number | null | undefined): Promise<any[]> {
  const wanted = projectId == null || projectId === 'none' ? '' : String(projectId);
  return (await localPersistence.getAllResources(type))
    .filter((file) => !file.is_deleted && String(file.project_id ?? '') === wanted);
}

/** Deletes every file of a Guest Project for good, with its draft, as the confirmation of the Project says. */
export async function deleteGuestProjectFiles(projectId: string | number): Promise<void> {
  for (const type of FILE_TYPES) {
    for (const file of await localPersistence.getAllResources(type)) {
      if (String(file.project_id) !== String(projectId)) continue;
      await localPersistence.deleteResource(file.id);
      await localPersistence.clearDraft(DRAFT_TYPE[type], file.uid ?? file.id);
    }
  }
}

/** The Guest Projects and files outside the Trash, latest change first, without the file content. */
async function readGuestWorkspace() {
  const [projects, ...lists] = await Promise.all([
    localPersistence.getAllResources('project'),
    ...FILE_TYPES.map((type) => localPersistence.getAllResources(type)),
  ]);
  const activeProjects = projects.filter((project) => !project.is_deleted);
  const projectById = new Map(activeProjects.map((project) => [String(project.id), project]));
  const files = lists
    .flatMap((items, index) => items.filter((item) => !item.is_deleted).map((item) => ({
      id: item.id,
      uid: item.uid,
      type: FILE_TYPES[index],
      name: item.name ?? item.title,
      project_id: item.project_id ?? null,
      project: projectById.get(String(item.project_id)) ?? null,
      updated_at: item.updated_at ?? item.created_at,
    })))
    .sort((a, b) => new Date(b.updated_at ?? 0).getTime() - new Date(a.updated_at ?? 0).getTime());
  return { projects: activeProjects, files };
}

/** The Dashboard's recent files, shaped like `/api/search/recent`, and the number of files per Project. */
export async function loadGuestDashboard() {
  const { files } = await readGuestWorkspace();
  const summaries: Record<string, GuestProjectSummary> = {};
  for (const file of files) {
    if (!file.project) continue;
    const summary = summaries[String(file.project.id)] ??= { notes: 0, diagrams: 0, drawings: 0, flowcharts: 0 };
    summary[SUMMARY_KEY[file.type]] += 1;
  }
  const recent = files.slice(0, RECENT_LIMIT).map((file) => ({
    ...file, type: SUMMARY_KEY[file.type], group: SUMMARY_KEY[file.type], workspace: file.project,
  }));
  return { recent, summaries };
}

/** A file in a Project that is in the Trash cannot be opened. */
const isReachable = (file: { project_id: unknown; project: unknown }) => file.project_id === null || file.project !== null;

/** Shaped and sorted like `/api/search`: what fits best first, or without a query what changed last. */
export async function searchGuestFiles(query: string, type?: GuestFileType | 'workspace') {
  const { projects, files } = await readGuestWorkspace();
  const reachable = files.filter(isReachable);
  const best = <T extends { name?: string }>(items: T[], limit: number) => (query
    ? items.map((item) => ({ item, rank: nameRank(String(item.name ?? ''), query) })).filter(({ rank }) => rank >= 0)
      .sort((a, b) => a.rank - b.rank).map(({ item }) => item)
    : items).slice(0, limit);
  const changedAt = (item: any) => new Date(item.updated_at ?? item.created_at ?? 0).getTime();
  const foundFiles = type === 'workspace' ? []
    : best(reachable.filter((file) => !type || file.type === type), !query ? RECENT_LIMIT : type ? SEARCH_LIMIT.oneType : SEARCH_LIMIT.files);
  const foundProjects = type === 'workspace' || (!type && query)
    ? best([...projects].sort((a, b) => changedAt(b) - changedAt(a)), type ? SEARCH_LIMIT.oneType : SEARCH_LIMIT.projects) : [];
  return [
    ...foundFiles.map((file) => ({ ...file, workspace: file.project })),
    ...foundProjects.map((project) => ({
      id: project.id, uid: project.uid, name: project.name, type: 'workspace', updated_at: project.updated_at,
      file_count: reachable.filter((file) => String(file.project_id) === String(project.id)).length,
    })),
  ];
}

/** A file in a Project that is in the Trash cannot be opened. */
const isReachable = (file: { project_id: unknown; project: unknown }) => file.project_id === null || file.project !== null;

/** How many files each Project has and when the last one changed, with "null" for the files without a Project. */
export async function countGuestFiles(): Promise<Record<string, { files: number; updatedAt: string | null }>> {
  const { files } = await readGuestWorkspace();
  const counts: Record<string, { files: number; updatedAt: string | null }> = {};
  // The latest change comes first.
  for (const file of files.filter(isReachable)) (counts[String(file.project?.id ?? null)] ??= { files: 0, updatedAt: file.updated_at ?? null }).files += 1;
  return counts;
}

/** The files that can be opened, of those that `keys` (`type:uid`) names, in the same order. */
export async function listGuestFiles(keys: readonly string[]) {
  const { files } = await readGuestWorkspace();
  const byKey = new Map(files.filter(isReachable).map((file) => [`${file.type}:${file.uid ?? file.id}`, file]));
  return keys.flatMap((key) => byKey.get(key) ?? []);
}
