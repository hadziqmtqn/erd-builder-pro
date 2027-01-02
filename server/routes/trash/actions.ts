import { deleteDesktopImages } from "../../lib/desktop-images.js";
import { deleteEntityRevisions } from "../../lib/entity-history.js";
import { notifyFileTrash } from "../../lib/file-notifications.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { ownFilesWhere } from "../../lib/team-scope.js";
import { deleteDbClientForever } from "../db-clients/service.js";
import { permanentDeleteDiagram } from "../diagrams/service.js";
import { extractR2KeysFromDrawingData } from "../drawings/service.js";
import { extractR2KeysFromContent } from "../notes/service.js";
import { projectRefusal, refusalMessage, type ProjectRefusal } from "../projects/refusal.js";
import { permanentDeleteProject } from "../projects/service.js";
import { listTrash } from "./list.js";
import { ALL_KINDS, FILE_KINDS, isFileWhere, storedKinds, tableOf, visibleKinds, type FileKind, type ItemRef, type TrashType } from "./kinds.js";

/** `not_found` also stands for what belongs to somebody else, so an answer never tells that it exists. */
export type Failure = ItemRef & { reason: "not_found" | "project_in_trash" | "refused" | "failed"; message?: string };
export type UndoItem = ItemRef & { deletedAt: Date | null };
type OwnFile = { type: FileKind; id: number; uid: string | null; name: string | null; projectId: number | null; deletedAt: Date | null; project: { id: number; isDeleted: boolean | null; deletedAt: Date | null } | null };

/** NULL in files of older versions means that they are not in the Trash. DB Clients have no NULL there. */
const activeWhere = (type: TrashType) => (type === "db-client" ? { isDeleted: false } : { OR: [{ isDeleted: false }, { isDeleted: null }] });
const keyOf = (item: ItemRef) => `${item.type}:${item.id}`;
const unique = <T extends ItemRef>(items: T[]): T[] => [...new Map(items.map((item) => [keyOf(item), item])).values()];

/** The refusal of a Project in the words of the Project routes, or the same answer as for one that does not exist. */
const refused = (id: number, action: "restore" | "permanently delete", reason: ProjectRefusal): Failure =>
  reason === "not_creator" ? { type: "project", id, reason: "not_found" } : { type: "project", id, reason: "refused", message: refusalMessage(action, reason) };

/** Of these files, the ones that are the user's own, in the active workspace and in the asked state. */
async function ownFiles(items: ItemRef[], userId: string, isDeleted: boolean): Promise<Map<string, OwnFile>> {
  const found = await Promise.all((await visibleKinds()).map(async (type) => {
    const ids = items.filter((item) => item.type === type).map((item) => item.id);
    if (ids.length === 0) return [];
    const { name } = FILE_KINDS[type];
    const state = isDeleted ? { isDeleted: true } : activeWhere(type);
    const rows = await tableOf(type).findMany({
      where: { AND: [{ id: { in: ids } }, state, ownFilesWhere(userId), ...isFileWhere(type)] },
      select: { id: true, uid: true, [name]: true, projectId: true, deletedAt: true, project: { select: { id: true, isDeleted: true, deletedAt: true } } },
    });
    return rows.map((row: any): OwnFile => ({ ...row, type, id: Number(row.id), name: row[name], projectId: row.projectId == null ? null : Number(row.projectId) }));
  }));
  return new Map(found.flat().map((file) => [keyOf(file), file]));
}

/**
 * A Project goes back with the files that went to the Trash with it. A file whose Project is in the Trash too only goes
 * back when the user said so (`withProjects`); that brings back the Project, but none of its other files. Everything
 * that can go back does, in one step, and `undo` names exactly what it was.
 */
export async function restoreItems(userId: string, requested: ItemRef[], withProjects: boolean) {
  const db = prisma as any;
  const items = unique(requested);
  const own = await ownFiles(items, userId, true);
  const failed: Failure[] = [];
  const projects = new Map<number, Date | null>();
  const undo = new Map<string, UndoItem>();

  const takeProject = async (id: number): Promise<Failure | null> => {
    if (projects.has(id)) return null;
    const reason = await projectRefusal(id, userId);
    if (reason) return refused(id, "restore", reason);
    const project = await db.project.findFirst({ where: { id, isDeleted: true }, select: { deletedAt: true } });
    if (!project) return { type: "project", id, reason: "not_found" };
    projects.set(id, project.deletedAt);
    undo.set(keyOf({ type: "project", id }), { type: "project", id, deletedAt: project.deletedAt });
    return null;
  };

  for (const { id } of items.filter((item) => item.type === "project")) {
    const failure = await takeProject(id);
    if (failure) { failed.push(failure); continue; }
    const deletedAt = projects.get(id) ?? null;
    for (const type of storedKinds()) {
      const files = await tableOf(type).findMany({ where: { projectId: id, isDeleted: true, deletedAt, ...(type === "db-client" ? { userId } : {}) }, select: { id: true } });
      for (const file of files) undo.set(keyOf({ type, id: Number(file.id) }), { type, id: Number(file.id), deletedAt });
    }
  }

  const restoredFiles: OwnFile[] = [];
  for (const item of items.filter((entry) => entry.type !== "project")) {
    const file = own.get(keyOf(item));
    if (!file) { failed.push({ ...item, reason: "not_found" }); continue; }
    if (file.project?.isDeleted && !projects.has(Number(file.project.id))) {
      const failure = withProjects ? await takeProject(Number(file.project.id)) : null;
      if (!withProjects || failure) { failed.push({ ...item, reason: "project_in_trash", ...(failure && { message: failure.message ?? refusalMessage("restore", "not_creator") }) }); continue; }
    }
    undo.set(keyOf(item), { type: item.type, id: item.id, deletedAt: file.deletedAt });
    restoredFiles.push(file);
  }

  const changed = [...undo.values()];
  if (changed.length) {
    await db.$transaction((["project", ...ALL_KINDS] as const).flatMap((type) => {
      const ids = changed.filter((item) => item.type === type).map((item) => item.id);
      return ids.length ? [tableOf(type).updateMany({ where: { id: { in: ids }, isDeleted: true }, data: { isDeleted: false, deletedAt: null } })] : [];
    }));
  }
  await noticeForOne("file.restored", changed, restoredFiles, userId);
  const failures = new Set(failed.map(keyOf));
  return { restored: items.filter((item) => !failures.has(keyOf(item))), failed, undo: changed };
}

/** Undo of a restore: the same items go back with the moment they had, all of them or none. False when one has changed. */
export async function undoRestore(userId: string, requested: UndoItem[]): Promise<boolean> {
  const db = prisma as any;
  const now = new Date();
  // A moment in the future would keep an item from being purged.
  const items = unique(requested).map((item) => ({ ...item, deletedAt: item.deletedAt && item.deletedAt > now ? now : item.deletedAt }));
  const projects = new Set(items.filter((item) => item.type === "project").map((item) => item.id));
  for (const id of projects) {
    if (await projectRefusal(id, userId)) return false;
  }
  const own = await ownFiles(items, userId, false);
  const files = items.filter((item) => item.type !== "project");
  const alone = files.filter((item) => own.has(keyOf(item)));

  // One write for the items that go back to the same moment. projectRefusal has just said that every file in these
  // Projects is the user's own, so those need no more than their Project.
  const groups = new Map<string, { type: TrashType; deletedAt: Date | null; where: Record<string, unknown>; ids: number[] }>();
  for (const item of items) {
    const withProject = item.type !== "project" && !own.has(keyOf(item));
    const key = `${item.type}:${item.deletedAt?.getTime()}:${withProject}`;
    const group = groups.get(key) ?? { type: item.type, deletedAt: item.deletedAt, where: withProject ? { userId, projectId: { in: [...projects] } } : {}, ids: [] };
    group.ids.push(item.id);
    groups.set(key, group);
  }

  const undone = await db.$transaction(async (tx: any) => {
    let count = 0;
    for (const { type, deletedAt, where, ids } of groups.values()) {
      const changed = await tableOf(type, tx).updateMany({ where: { AND: [{ id: { in: ids } }, where, activeWhere(type)] }, data: { isDeleted: true, deletedAt } });
      count += changed.count;
    }
    if (count !== items.length) throw new ChangedSince();
    // Something else in the Project was added or restored since: it would stay behind in a deleted Project.
    for (const type of projects.size ? storedKinds() : []) {
      const left = await tableOf(type, tx).findFirst({ where: { AND: [{ projectId: { in: [...projects] } }, activeWhere(type), ...isFileWhere(type)] }, select: { id: true } });
      if (left) throw new ChangedSince();
    }
    return true;
  }, { timeout: 30_000 }).catch((error: unknown) => {
    if (error instanceof ChangedSince) return false;
    throw error;
  });
  if (undone) await noticeForOne("file.deleted", items, alone.map((item) => own.get(keyOf(item))!), userId);
  return undone;
}
class ChangedSince extends Error {}

/** The notice that restoring or deleting this one file sends (NOT-001.6). Several at once, or a Project, send none. */
async function noticeForOne(event: "file.restored" | "file.deleted", changed: ItemRef[], files: OwnFile[], userId: string) {
  if (changed.length !== 1 || files.length !== 1) return;
  const { notice } = FILE_KINDS[files[0].type];
  if (notice) await notifyFileTrash(event, notice, files[0], userId);
}

/** False when the file is not in the Trash any more, such as after a restore in another tab. */
async function deleteFile(file: OwnFile, userId: string): Promise<boolean> {
  const where = { id: file.id, isDeleted: true };
  const { history } = FILE_KINDS[file.type];
  const current = await tableOf(file.type).findFirst({
    where,
    select: { id: true, ...(file.type === "notes" ? { content: true } : file.type === "drawings" ? { data: true } : file.type === "db-client" ? { legacyDiagramId: true } : {}) },
  });
  if (!current) return false;
  if (file.type === "db-client") await deleteDbClientForever(current, userId);
  else if (file.type === "erd") await permanentDeleteDiagram(file.id);
  else {
    if ((await tableOf(file.type).deleteMany({ where })).count === 0) return false;
    if (history) await deleteEntityRevisions(history, [file.id]);
    await deleteDesktopImages(userId, file.type === "notes" ? extractR2KeysFromContent(current.content ?? "") : file.type === "drawings" ? extractR2KeysFromDrawingData(current.data ?? "") : []);
  }
  return true;
}

/** Deletes the user's own items that are in the Trash. One that fails is named and does not stop the others. */
export async function deleteItems(userId: string, requested: ItemRef[]) {
  const items = unique(requested);
  const own = await ownFiles(items, userId, true);
  const deleted: ItemRef[] = [];
  const failed: Failure[] = [];
  const attempt = async (item: ItemRef, run: () => Promise<Failure | null>) => {
    try {
      const failure = await run();
      if (failure) failed.push(failure); else deleted.push(item);
    } catch (error) {
      logger.error({ err: error instanceof Error ? error.message : error, type: item.type, id: item.id }, "[Trash] delete forever failed");
      failed.push({ ...item, reason: "failed" });
    }
  };
  // Files first: a Project deletes what is still in it.
  for (const item of items.filter((entry) => entry.type !== "project")) {
    const file = own.get(keyOf(item));
    await attempt(item, async () => (file && await deleteFile(file, userId) ? null : { ...item, reason: "not_found" }));
  }
  for (const item of items.filter((entry) => entry.type === "project")) {
    await attempt(item, async () => {
      if (!await tableOf("project").findFirst({ where: { id: item.id, userId, isDeleted: true }, select: { id: true } })) return { ...item, reason: "not_found" };
      const outcome = await permanentDeleteProject(item.id, userId);
      return outcome.success ? null : refused(item.id, "permanently delete", outcome.reason!);
    });
  }
  return { deleted, failed };
}

/** Empty Trash: what the list shows as the user's own, without anything that was deleted after they loaded it. */
export async function emptyTrash(userId: string, listedBefore: Date | null) {
  const { items } = await listTrash(userId);
  const own = items.filter((item) => item.lock === null && (!listedBefore || !item.deletedAt || item.deletedAt <= listedBefore));
  return deleteItems(userId, own.map(({ type, id }) => ({ type, id })));
}
