import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { notifyFileMoved, notifyFileTrash } from "../../lib/file-notifications.js";
import { createPersonalFile } from "../../lib/personal-file-quota.js";
import { ownFileIdentifierWhere, editableFileIdentifierWhere, fileIdentifierWhere, fileScopeWhere } from "../../lib/team-scope.js";
import { fileOrder, type FileSort } from "../../lib/file-order.js";
import { isForeignProjectMove } from "../../lib/project-access.js";
import { PUBLICLY_SHARED } from "../../lib/share-access.js";
import { logger } from "../../lib/logger.js";
import { deleteEntityRevisions } from "../../lib/entity-history.js";

// ── Helpers ──

function uidWhere(uid: string, userId: string) {
  return fileIdentifierWhere(uid, userId);
}

function creatorUidWhere(uid: string, userId: string) {
  return ownFileIdentifierWhere(uid, userId);
}

function editableUidWhere(uid: string, userId: string) {
  return editableFileIdentifierWhere(uid, userId);
}

function whereClause(userId: string, query: {
  projectId?: string | null;
  q?: string;
  isPublic?: boolean | null;
  sourceType?: string;
}) {
  const where: any = { isDeleted: false, AND: [fileScopeWhere(userId)] };

  if (query.isPublic !== null && query.isPublic !== undefined) {
    where.isPublic = query.isPublic;
  }
  if (query.sourceType) {
    where.sourceType = query.sourceType;
  } else {
    where.OR = [{ sourceType: null }, { sourceType: { not: "production_db" } }];
  }
  if (query.q?.trim()) {
    where.name = { contains: query.q.trim(), mode: "insensitive" };
  }
  if (query.projectId === "null") {
    where.projectId = null;
  } else if (query.projectId && query.projectId !== "all" && !isNaN(Number(query.projectId))) {
    where.projectId = Number(query.projectId);
  }
  return where;
}

async function excludeDeletedProjectIds(): Promise<number[]> {
  const deleted = await prisma?.project.findMany({
    where: { isDeleted: true },
    select: { id: true },
  });
  return deleted?.map(p => Number(p.id)) || [];
}

async function addDeletedProjectFilter(where: any, _userId: string) {
  const deletedIds = await excludeDeletedProjectIds();
  if (deletedIds.length > 0) {
    where.AND = [...(where.AND || []), { OR: [
      { projectId: null }, { projectId: { notIn: deletedIds } },
    ] }];
  }
}

// Exported for use by save-service
export function uidWhereClause(uid: string, userId: string) {
  return uidWhere(uid, userId);
}

const LIST_SELECT = {
  id: true, uid: true, name: true, projectId: true,
  isPublic: true, shareToken: true, expiryDate: true,
  createdAt: true, updatedAt: true, isDeleted: true, userId: true,
  user: { select: { name: true, email: true } },
  sourceType: true, sourceConnectionId: true, dbmlSource: true,
  project: { select: { name: true, uid: true, id: true } },
} as const;

const TAB_SELECT = {
  id: true, uid: true, name: true, projectId: true,
  createdAt: true, updatedAt: true, isDeleted: true,
  sourceType: true, userId: true,
} as const;

function dedupe<T extends { id: any }>(arr: T[], label: string): T[] {
  const seen = new Set();
  const result: T[] = [];
  for (const item of arr) {
    if (seen.has(item.id)) {
      logger.warn({ label, item_id: item.id }, "Duplicate diagram item removed");
      continue;
    }
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

export { dedupe };

function normalizePersistedColumnDefault(value: any, isNullable: boolean): string | null {
  const normalized = value == null ? null : String(value).trim() || null;
  return !isNullable && normalized?.toUpperCase() === 'NULL' ? null : normalized;
}

function columnIsNullable(value: any): boolean {
  return value !== undefined ? Boolean(value) : true;
}

/** Writes one step of a save, in one transaction, and gives the results. */
export type WriteStep = (writes: Prisma.PrismaPromise<unknown>[]) => Promise<unknown[]>;

async function upsertEntities(rows: any[], diagramId: number, write: WriteStep) {
  if (rows.length === 0 || !prisma) return;
  await write(
    rows.map(e =>
      prisma!.entity.upsert({
        where: { id: e.id },
        create: {
          id: e.id, diagramId,
          name: e.name, x: e.x, y: e.y,
          color: e.color || "#6366f1",
          comment: e.comment || null,
        },
        update: {
          name: e.name, x: e.x, y: e.y,
          color: e.color || "#6366f1",
          comment: e.comment || null,
        },
      })
    )
  );
}

export { upsertEntities };

async function upsertColumns(rows: any[], write: WriteStep) {
  if (rows.length === 0 || !prisma) return;
  await write(
    rows.map(col =>
      prisma!.column.upsert({
        where: { id: col.id },
        create: {
          id: col.id, entityId: col._entity_id,
          name: col.name, type: col.type,
          isPk: col.is_pk || false,
          isNullable: columnIsNullable(col.is_nullable),
          isUnique: Boolean(col.is_unique),
          defaultValue: normalizePersistedColumnDefault(col.default_value, columnIsNullable(col.is_nullable)),
          enumValues: col.enum_values || null,
          comment: col.comment || null,
          maxLength: col.max_length ?? null,
          numericPrecision: col.numeric_precision ?? null,
          numericScale: col.numeric_scale ?? null,
          sortOrder: col.sort_order || 0,
        },
        update: {
          entityId: col._entity_id, name: col.name, type: col.type,
          isPk: col.is_pk || false,
          isNullable: columnIsNullable(col.is_nullable),
          isUnique: Boolean(col.is_unique),
          defaultValue: normalizePersistedColumnDefault(col.default_value, columnIsNullable(col.is_nullable)),
          enumValues: col.enum_values || null,
          comment: col.comment || null,
          maxLength: col.max_length ?? null,
          numericPrecision: col.numeric_precision ?? null,
          numericScale: col.numeric_scale ?? null,
          sortOrder: col.sort_order || 0,
        },
      })
    )
  );
}

export { upsertColumns };

async function upsertRelationships(rows: any[], diagramId: number, write: WriteStep) {
  if (rows.length === 0 || !prisma) return;
  await write(
    rows.map(r =>
      prisma!.relationship.upsert({
        where: { id: r.id },
        create: {
          id: r.id, diagramId,
          sourceEntityId: r.source_entity_id,
          targetEntityId: r.target_entity_id,
          sourceColumnId: r.source_column_id || null,
          targetColumnId: r.target_column_id || null,
          sourceHandle: r.source_handle || null,
          targetHandle: r.target_handle || null,
          type: r.type || "one-to-many",
          label: r.label || null,
          onDelete: r.on_delete || null,
          onUpdate: r.on_update || null,
          constraintName: r.constraint_name || null,
        },
        update: {
          diagramId,
          sourceEntityId: r.source_entity_id,
          targetEntityId: r.target_entity_id,
          sourceColumnId: r.source_column_id || null,
          targetColumnId: r.target_column_id || null,
          sourceHandle: r.source_handle || null,
          targetHandle: r.target_handle || null,
          type: r.type || "one-to-many",
          label: r.label || null,
          onDelete: r.on_delete || null,
          onUpdate: r.on_update || null,
          constraintName: r.constraint_name || null,
        },
      })
    )
  );
}

export { upsertRelationships };

async function upsertTableConstraints(rows: any[], write: WriteStep) {
  if (rows.length === 0 || !prisma) return;
  await write(rows.map(constraint => prisma!.tableConstraint.upsert({
    where: { id: constraint.id },
    create: {
      id: constraint.id,
      entityId: constraint._entity_id,
      kind: constraint.kind,
      name: constraint.name || null,
      columnIds: Array.isArray(constraint.column_ids) ? JSON.stringify(constraint.column_ids) : constraint.column_ids || null,
      expression: constraint.expression || null,
    },
    update: {
      entityId: constraint._entity_id,
      kind: constraint.kind,
      name: constraint.name || null,
      columnIds: Array.isArray(constraint.column_ids) ? JSON.stringify(constraint.column_ids) : constraint.column_ids || null,
      expression: constraint.expression || null,
    },
  })));
}

async function upsertTableIndexes(rows: any[], write: WriteStep) {
  if (rows.length === 0 || !prisma) return;
  await write(rows.map(index => prisma!.tableIndex.upsert({
    where: { id: index.id },
    create: {
      id: index.id,
      entityId: index._entity_id,
      name: index.name,
      columnIds: Array.isArray(index.column_ids) ? JSON.stringify(index.column_ids) : String(index.column_ids || "[]"),
      isUnique: Boolean(index.is_unique),
      algorithm: index.algorithm || null,
    },
    update: {
      entityId: index._entity_id,
      name: index.name,
      columnIds: Array.isArray(index.column_ids) ? JSON.stringify(index.column_ids) : String(index.column_ids || "[]"),
      isUnique: Boolean(index.is_unique),
      algorithm: index.algorithm || null,
    },
  })));
}

export { upsertTableConstraints, upsertTableIndexes };

// ── CRUD ──

export async function listDiagrams(
  userId: string,
  params: { limit: number; offset: number; projectId?: string; q?: string; sort?: FileSort; isPublic?: boolean | null; sourceType?: string; summary?: boolean }
) {
  const where = whereClause(userId, params);
  await addDeletedProjectFilter(where, userId);

  const [data, total] = await Promise.all([
    prisma?.diagram.findMany({
      where,
      orderBy: fileOrder(params.sort),
      skip: params.offset,
      take: params.limit,
      select: params.summary ? TAB_SELECT : LIST_SELECT,
    }) || Promise.resolve([]),
    prisma?.diagram.count({ where }) || Promise.resolve(0),
  ]);
  return { data: data || [], total: total || 0 };
}

export async function createDiagram(data: {
  name: string; projectId?: number | null; userId: string; uid?: string;
}) {
  if (!prisma) throw new Error("Database connection not available");
  return createPersonalFile("diagrams", data.userId, (db) => db.diagram.create({
    data: {
      name: data.name,
      projectId: data.projectId ?? null,
      uid: data.uid || undefined,
      userId: data.userId,
    },
  }));
}

export async function getDiagram(uid: string, userId: string) {
  const diagram = await prisma?.diagram.findFirst({
    where: uidWhere(uid, userId),
  });
  return diagram || null;
}

export async function updateDiagram(
  uid: string, userId: string,
  data: { name?: string; projectId?: number | null }
) {
  if (!prisma) throw new Error("Database connection not available");
  const existing = await prisma.diagram.findFirst({
    where: editableUidWhere(uid, userId),
  });
  if (!existing) return null;
  if (isForeignProjectMove(existing, userId, data.projectId)) return null;

  const updatePayload: any = {};
  if (data.name !== undefined) updatePayload.name = data.name;
  if (data.projectId !== undefined) updatePayload.projectId = data.projectId;

  await prisma.diagram.update({ where: { id: Number(existing.id) }, data: updatePayload });
  await notifyFileMoved("diagram", existing, data.projectId, userId);
  return { success: true };
}

export async function softDeleteDiagram(uid: string, userId: string) {
  const existing = await prisma?.diagram.findFirst({
    where: creatorUidWhere(uid, userId),
  });
  if (!existing) return null;

  // NOT-001.6: only a real change notifies, so a repeated request never sends a second notice.
  const changed = await prisma?.diagram.updateMany({
    where: { id: Number(existing.id), OR: [{ isDeleted: false }, { isDeleted: null }] },
    data: { isDeleted: true, deletedAt: new Date() },
  });
  if (changed?.count) await notifyFileTrash("file.deleted", "diagram", existing, userId);
  return { success: true };
}

export async function restoreDiagram(uid: string, userId: string) {
  const existing = await prisma?.diagram.findFirst({
    where: creatorUidWhere(uid, userId),
  });
  if (!existing) return null;

  const changed = await prisma?.diagram.updateMany({
    where: { id: Number(existing.id), isDeleted: true },
    data: { isDeleted: false, deletedAt: null },
  });
  if (changed?.count) await notifyFileTrash("file.restored", "diagram", existing, userId);
  return { success: true };
}

export async function getDiagramForPermanentDelete(uid: string, userId: string) {
  return prisma?.diagram.findFirst({
    where: creatorUidWhere(uid, userId),
    select: { id: true },
  }) || null;
}

export async function permanentDeleteDiagram(diagramId: number) {
  if (!prisma) return;
  await prisma.$transaction(async (tx) => {
    await tx.relationship.deleteMany({ where: { diagramId } });
    const entities = await tx.entity.findMany({
      where: { diagramId },
      select: { id: true },
    });
    const entityIds = entities.map(e => e.id);
    if (entityIds.length > 0) {
      await tx.column.deleteMany({ where: { entityId: { in: entityIds } } });
    }
    await tx.entity.deleteMany({ where: { diagramId } });
    await tx.diagram.deleteMany({ where: { id: diagramId } });
  });
  await deleteEntityRevisions("diagrams", [diagramId]);
}

// ── Public / Share ──

export async function getPublicDiagram(uid: string) {
  return prisma?.diagram.findUnique({
    where: { uid, ...PUBLICLY_SHARED },
    include: { project: { select: { name: true, isDeleted: true } } },
  });
}

export async function updateDiagramShare(
  uid: string, userId: string,
  data: { isPublic: boolean; shareToken?: string | null; expiryDate?: Date | null }
) {
  const current = await prisma?.diagram.findFirst({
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

  return prisma?.diagram.update({ where: { id: Number(current.id) }, data: updateData });
}
