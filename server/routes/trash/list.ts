import { prisma } from "../../lib/prisma.js";
import { trashPurgeDate, trashRetentionDays } from "../../lib/storage-maintenance.js";
import { storageTrackingEnabled } from "../../lib/storage-usage.js";
import { currentTeamScope, fileScopeWhere, ownFilesWhere, projectScopeWhere } from "../../lib/team-scope.js";
import { FILE_KINDS, isFileWhere, sameMoment, storedKinds, tableOf, visibleKinds, type FileKind, type TrashType } from "./kinds.js";

/**
 * Why the user cannot restore or delete an item that they can see: somebody else created it, a Manager limited them in
 * its Project (COL-007), or the Project holds files of other members (DATA-002). Only for the page; every action checks again.
 */
export type TrashLock = "creator" | "view_only" | "member_files";

export type TrashFile = { type: FileKind; id: number; uid: string; name: string; lock: TrashLock | null };
export type TrashItem = {
  type: TrashType;
  id: number;
  uid: string;
  name: string;
  lock: TrashLock | null;
  /** The creator, and only in a Team: nobody else can delete an item. */
  deletedBy: string | null;
  deletedAt: Date | null;
  deletedForeverOn: Date | null;
  projectId: number | null;
  projectName: string | null;
  /** True for a file that was deleted before its Project was. */
  isProjectInTrash: boolean;
  /** Only for a Project: the files that went to the Trash with it, which are no items of their own. */
  files?: TrashFile[];
  /** Only for a Project: every file in it, also those deleted before it. "Delete forever" deletes them all. */
  allFileCount?: number;
};

const time = (value: Date | null) => value?.getTime() ?? 0;
const uidOf = (row: any) => String(row.uid ?? row.id);

async function trashedFiles(kind: FileKind, userId: string) {
  const { name } = FILE_KINDS[kind];
  const inTrash = [{ isDeleted: true }, fileScopeWhere(userId), ...isFileWhere(kind)];
  const [rows, own] = await Promise.all([
    tableOf(kind).findMany({
      where: { AND: inTrash },
      select: { id: true, uid: true, [name]: true, userId: true, deletedAt: true, projectId: true, project: { select: { name: true, isDeleted: true, deletedAt: true } } },
    }),
    tableOf(kind).findMany({ where: { AND: [{ isDeleted: true }, ownFilesWhere(userId)] }, select: { id: true } }),
  ]);
  const ownIds = new Set(own.map((row: any) => Number(row.id)));
  return rows.map((row: any) => ({
    ...row,
    kind,
    id: Number(row.id),
    name: row[name],
    projectId: row.projectId == null ? null : Number(row.projectId),
    lock: (ownIds.has(Number(row.id)) ? null : row.userId === userId ? "view_only" : "creator") as TrashLock | null,
  }));
}

/** Every file of these Projects, in the Trash or not, with who created it. */
async function filesInProjects(projectIds: number[]): Promise<Array<{ projectId: number; userId: string | null }>> {
  if (projectIds.length === 0) return [];
  const found = await Promise.all(storedKinds().map((kind) =>
    tableOf(kind).findMany({ where: { AND: [{ projectId: { in: projectIds } }, ...isFileWhere(kind)] }, select: { projectId: true, userId: true } })));
  return found.flat().map((row: any) => ({ projectId: Number(row.projectId), userId: row.userId }));
}

/** One list of what is in the Trash of the active workspace, newest first. Files deleted with their Project are inside it. */
export async function listTrash(userId: string) {
  const db = prisma as any;
  const scope = currentTeamScope();
  const teamId = scope?.mode === "team" ? scope.teamId : null;
  const kinds = await visibleKinds();
  const listedAt = new Date();
  const [projects, team, ...perKind] = await Promise.all([
    db.project.findMany({
      where: { isDeleted: true, ...projectScopeWhere(userId) },
      select: { id: true, uid: true, name: true, userId: true, deletedAt: true },
    }),
    teamId ? db.team.findUnique({ where: { id: teamId }, select: { updatedAt: true } }) : null,
    ...kinds.map((kind) => trashedFiles(kind, userId)),
  ]);
  const files = perKind.flat();
  const inProjects = await filesInProjects(projects.map((project: any) => Number(project.id)));
  const creators = teamId ? [...new Set([...projects, ...files].map((row: any) => row.userId).filter(Boolean))] : [];
  const users = creators.length ? await db.user.findMany({ where: { id: { in: creators } }, select: { id: true, name: true, email: true } }) : [];
  const names = new Map<string, string>(users.map((user: any) => [user.id, user.name || user.email]));

  const common = (row: any) => ({
    id: Number(row.id),
    uid: uidOf(row),
    name: row.name ?? "",
    deletedBy: teamId ? names.get(row.userId) ?? null : null,
    deletedAt: row.deletedAt,
    deletedForeverOn: trashPurgeDate(row.deletedAt, team?.updatedAt ?? null),
  });
  const wentWithProject = (file: any) => file.project?.isDeleted === true && sameMoment(file.deletedAt, file.project.deletedAt);

  const items: TrashItem[] = [
    ...projects.map((project: any): TrashItem => {
      const all = inProjects.filter((file) => file.projectId === Number(project.id));
      return {
        ...common(project),
        type: "project",
        lock: project.userId !== userId ? "creator" : all.some((file) => file.userId !== userId) ? "member_files" : null,
        projectId: null,
        projectName: null,
        isProjectInTrash: false,
        files: files.filter((file: any) => file.projectId === Number(project.id) && wentWithProject(file))
          .map((file: any) => ({ type: file.kind, id: file.id, uid: uidOf(file), name: file.name ?? "", lock: file.lock }))
          .sort((a: TrashFile, b: TrashFile) => a.name.localeCompare(b.name)),
        allFileCount: all.length,
      };
    }),
    ...files.filter((file: any) => !wentWithProject(file)).map((file: any): TrashItem => ({
      ...common(file),
      type: file.kind,
      lock: file.lock,
      projectId: file.projectId,
      projectName: file.project?.name ?? null,
      isProjectInTrash: file.project?.isDeleted === true,
    })),
  ];
  items.sort((a, b) => time(b.deletedAt) - time(a.deletedAt) || a.name.localeCompare(b.name));
  // 0 means that nothing is purged: the Self-host default, and always so on SQLite, where no cleanup runs (Q19).
  return { items, retentionDays: storageTrackingEnabled() ? trashRetentionDays() : 0, listedAt };
}
