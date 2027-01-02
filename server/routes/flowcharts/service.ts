import { prisma } from "../../lib/prisma.js";
import { notifyFileMoved, notifyFileTrash } from "../../lib/file-notifications.js";
import { captureEntityRevisionSafely, deleteEntityRevisions } from "../../lib/entity-history.js";
import { isDesktopMode, isLocalPostgres } from "../../lib/config.js";
import { createPersonalFile } from "../../lib/personal-file-quota.js";
import { versionedWhere, writeOnVersion } from "../../lib/versioned-write.js";
import { lastSave, versionAndLastSave, type SaveId } from "../../lib/last-save.js";
import { ownFileIdentifierWhere, editableFileIdentifierWhere, fileIdentifierWhere, fileScopeWhere, projectScopeWhere } from "../../lib/team-scope.js";
import { fileOrder, type FileSort } from "../../lib/file-order.js";
import { isForeignProjectMove } from "../../lib/project-access.js";
import { PUBLICLY_SHARED } from "../../lib/share-access.js";

// Helper: build uid-or-id where clause that works with both UUIDs and numeric IDs
// Prisma's @prisma/adapter-pg throws "Argument id is missing" when id is NaN
function uidWhere(uid: string, userId: string) {
  return fileIdentifierWhere(uid, userId);
}

function creatorUidWhere(uid: string, userId: string) {
  return ownFileIdentifierWhere(uid, userId);
}

function editableUidWhere(uid: string, userId: string) {
  return editableFileIdentifierWhere(uid, userId);
}

function conditions(userId: string, query: {
  projectId?: string | null;
  q?: string;
  isPublic?: boolean | null;
}) {
  const conditions: any[] = [
    { isDeleted: false },
    fileScopeWhere(userId),
  ];

  if (query.isPublic !== null && query.isPublic !== undefined) {
    conditions.push({ isPublic: query.isPublic });
  }
  if (query.q?.trim()) {
    conditions.push({ title: { contains: query.q.trim(), mode: "insensitive" } });
  }
  if (query.projectId === "null") {
    conditions.push({ projectId: null });
  } else if (query.projectId && query.projectId !== "all" && !isNaN(Number(query.projectId))) {
    conditions.push({ projectId: Number(query.projectId) });
  }
  return conditions;
}

async function excludeDeletedProjects(userId: string): Promise<any[]> {
  const deleted = await prisma?.project.findMany({
    where: { ...projectScopeWhere(userId), isDeleted: true },
    select: { id: true },
  });
  return deleted?.map(p => p.id) || [];
}

async function addDeletedProjectFilter(conditions: any[], userId: string) {
  const deletedIds = await excludeDeletedProjects(userId);
  if (deletedIds.length > 0) {
    conditions.push({
      OR: [
        { projectId: null },
        { projectId: { notIn: deletedIds } },
      ],
    });
  }
}

const LIST_SELECT = {
  id: true, uid: true, title: true, projectId: true,
  isPublic: true, shareToken: true, expiryDate: true,
  createdAt: true, updatedAt: true, isDeleted: true, userId: true,
  user: { select: { name: true, email: true } },
  project: { select: { name: true, uid: true, id: true } },
} as const;

// ── Flowcharts ──

export async function listFlowcharts(
  userId: string,
  params: { limit: number; offset: number; projectId?: string; q?: string; sort?: FileSort; isPublic?: boolean | null }
) {
  const conds = conditions(userId, params);
  await addDeletedProjectFilter(conds, userId);
  const where = { AND: conds };

  const [data, total] = await Promise.all([
    prisma?.flowchart.findMany({
      where,
      select: LIST_SELECT,
      orderBy: fileOrder(params.sort),
      skip: params.offset,
      take: params.limit,
    }),
    prisma?.flowchart.count({ where }),
  ]);
  return { data: data || [], total: total || 0 };
}

export async function createFlowchart(data: {
  title: string; fcData?: string; projectId?: number | null; userId: string; uid?: string;
}) {
  if (!prisma) throw new Error("Database connection not available");
  return createPersonalFile("flowcharts", data.userId, (db) => db.flowchart.create({
    data: {
      title: data.title,
      data: data.fcData || '{"nodes":[], "edges":[]}',
      projectId: data.projectId ?? null,
      userId: data.userId,
      ...(data.uid ? { uid: data.uid } : {}),
    },
  }));
}

export async function getFlowchart(uid: string, userId: string) {
  const flowchart = await prisma?.flowchart.findFirst({
    where: uidWhere(uid, userId),
    include: { user: { select: { name: true, email: true } } },
  });
  return flowchart || null;
}

export async function updateFlowchart(
  uid: string, userId: string,
  data: { title?: string; fcData?: string; projectId?: number | null; expectedVersion?: number; saveId?: SaveId }
) {
  if (!prisma) throw new Error("Database connection not available");
  const existing = await prisma.flowchart.findFirst({
    where: editableUidWhere(uid, userId),
  });
  if (!existing) return null;
  if (isForeignProjectMove(existing, userId, data.projectId)) return null;

  const updatePayload: any = { updatedAt: new Date() };
  // A move to another Project changes no content; keeping the version lets editors who have the file open keep saving (BUG-096).
  const moveOnly = data.projectId !== undefined && data.title === undefined && data.fcData === undefined;
  const movesVersion = (isDesktopMode() || isLocalPostgres()) && !moveOnly;
  if (data.title !== undefined) updatePayload.title = data.title;
  if (data.fcData !== undefined) updatePayload.data = data.fcData;
  if (data.projectId !== undefined) updatePayload.projectId = data.projectId;

  // Conditional write: a save based on an older version than the stored one changes no row and becomes a 409.
  const result = await writeOnVersion(data.expectedVersion, data.saveId, (base) => {
    const version = (base ?? existing.version ?? 0) + 1;
    return prisma!.flowchart.updateMany({
      where: versionedWhere(existing.id, base),
      data: movesVersion ? { ...updatePayload, version, ...lastSave(version, data.saveId) } : updatePayload,
    });
  }, () => prisma!.flowchart.findUnique({ where: { id: existing.id }, select: versionAndLastSave() }));
  if (result.outcome === "stored") return { success: true, version: result.currentVersion, updatedAt: existing.updatedAt };
  if (result.outcome !== "written") return { success: false, conflict: true, currentVersion: result.currentVersion };
  await captureEntityRevisionSafely({
    entityType: "flowcharts",
    entityId: existing.id,
    userId,
    snapshot: { title: existing.title, data: existing.data ?? "", project_id: existing.projectId ?? null },
  });
  await notifyFileMoved("flowchart", existing, data.projectId, userId);

  const updated = await prisma.flowchart.findUnique({ where: { id: existing.id }, select: { version: true, updatedAt: true } });
  return { success: true, version: updated?.version, updatedAt: updated?.updatedAt };
}

export async function softDeleteFlowchart(uid: string, userId: string) {
  const existing = await prisma?.flowchart.findFirst({
    where: creatorUidWhere(uid, userId),
  });
  if (!existing) return null;

  // NOT-001.6: only a real change notifies, so a repeated request never sends a second notice.
  const changed = await prisma?.flowchart.updateMany({
    where: { id: existing.id, OR: [{ isDeleted: false }, { isDeleted: null }] },
    data: { isDeleted: true, deletedAt: new Date() },
  });
  if (changed?.count) await notifyFileTrash("file.deleted", "flowchart", existing, userId);
  return { success: true };
}

export async function restoreFlowchart(uid: string, userId: string) {
  const existing = await prisma?.flowchart.findFirst({
    where: creatorUidWhere(uid, userId),
  });
  if (!existing) return null;

  const changed = await prisma?.flowchart.updateMany({
    where: { id: existing.id, isDeleted: true },
    data: { isDeleted: false, deletedAt: null },
  });
  if (changed?.count) await notifyFileTrash("file.restored", "flowchart", existing, userId);
  return { success: true };
}

export async function permanentDeleteFlowchart(uid: string, userId: string) {
  const existing = await prisma?.flowchart.findFirst({
    where: creatorUidWhere(uid, userId),
  });
  if (!existing) return null;

  await prisma?.flowchart.delete({ where: { id: existing.id } });
  await deleteEntityRevisions("flowcharts", [existing.id]);
  return { success: true };
}

// ── Public / Share ──

export async function getPublicFlowchart(uid: string) {
  return prisma?.flowchart.findFirst({
    where: { uid, ...PUBLICLY_SHARED },
    include: { project: { select: { name: true, isDeleted: true } } },
  });
}

export async function updateFlowchartShare(
  uid: string, userId: string,
  data: { isPublic: boolean; shareToken?: string | null; expiryDate?: Date | null }
) {
  const current = await prisma?.flowchart.findFirst({
    where: creatorUidWhere(uid, userId),
  });
  if (!current) return null;

  const updateData: any = {
    isPublic: data.isPublic,
    shareToken: data.isPublic ? data.shareToken ?? null : null,
    expiryDate: data.isPublic ? data.expiryDate ?? null : null,
  };

  if (data.isPublic) {
    if (!current.publishedAt) updateData.publishedAt = new Date();
  } else {
    updateData.publishedAt = null;
  }

  return prisma?.flowchart.update({ where: { id: current.id }, data: updateData });
}
