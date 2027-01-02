import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { randomUUID } from "crypto";
import { deleteDesktopImages } from "../../lib/desktop-images.js";
import { isDesktopMode } from "../../lib/config.js";
import { currentTeamScope, fileScopeWhere, projectScopeWhere } from "../../lib/team-scope.js";
import { canAddFilesRole, projectRolesFor } from "../../lib/project-access.js";
import { deleteEntityRevisions } from "../../lib/entity-history.js";
import { cleanUpDeleted, holdInTrash } from "../../lib/hold-in-trash.js";
import { extractR2KeysFromContent } from "../notes/service.js";
import { projectRefusal, type ProjectRefusal } from "./refusal.js";

// ── List ──

export async function listProjects(
  userId: string,
  params: { limit: number; offset: number; q?: string }
) {
  const { limit, offset, q } = params;
  const searchTerm = q?.trim();

  let whereClause: Record<string, any> = { ...projectScopeWhere(userId), isDeleted: false };
  const fileScope = fileScopeWhere(userId);

  if (searchTerm) {
    const containsFilter = (value: string) => ({ contains: value } as any);

    const [dMatches, nMatches, drMatches, fMatches, cMatches] = await Promise.all([
      prisma?.diagram.findMany({
        where: { name: containsFilter(searchTerm), ...fileScope, projectId: { not: null }, isDeleted: false, AND: [{ OR: [{ sourceType: null }, { sourceType: { not: "production_db" } }] }] },
        select: { projectId: true },
      }),
      prisma?.note.findMany({
        where: { title: containsFilter(searchTerm), ...fileScope, projectId: { not: null }, isDeleted: false },
        select: { projectId: true },
      }),
      prisma?.drawing.findMany({
        where: { title: containsFilter(searchTerm), ...fileScope, projectId: { not: null }, isDeleted: false },
        select: { projectId: true },
      }),
      prisma?.flowchart.findMany({
        where: { title: containsFilter(searchTerm), ...fileScope, projectId: { not: null }, isDeleted: false },
        select: { projectId: true },
      }),
      isDesktopMode() ? (prisma as any)?.dbClient.findMany({
        where: { name: containsFilter(searchTerm), userId, projectId: { not: null }, isDeleted: false },
        select: { projectId: true },
      }) : Promise.resolve([]),
    ]);

    const matchingProjectIds = new Set<number>([
      ...(dMatches || []).map(m => Number(m.projectId)).filter(n => !isNaN(n)),
      ...(nMatches || []).map(m => Number(m.projectId)).filter(n => !isNaN(n)),
      ...(drMatches || []).map(m => Number(m.projectId)).filter(n => !isNaN(n)),
      ...(fMatches || []).map(m => Number(m.projectId)).filter(n => !isNaN(n)),
      ...(cMatches || []).map((m: any) => Number(m.projectId)).filter((n: number) => !isNaN(n)),
    ]);

    if (matchingProjectIds.size > 0) {
      whereClause.OR = [
        { name: { contains: searchTerm, mode: "insensitive" } },
        { id: { in: Array.from(matchingProjectIds) } },
      ];
    } else {
      whereClause.name = { contains: searchTerm, mode: "insensitive" };
    }
  }

  const [projects, total] = await Promise.all([
    prisma?.project.findMany({
      where: whereClause,
      orderBy: { createdAt: "desc" },
      skip: offset,
      take: limit,
    }) || Promise.resolve([]),
    prisma?.project.count({ where: whereClause }) || Promise.resolve(0),
  ]);

  // Uncategorized files
  const searchLower = searchTerm?.toLowerCase();
  const uncategorizedBase = { ...fileScope, projectId: null, isDeleted: false } as const;
  const uDiagramFilter: Record<string, any> = { ...uncategorizedBase, OR: [{ sourceType: null }, { sourceType: { not: "production_db" } }] };
  const uNoteFilter: Record<string, any> = { ...uncategorizedBase };
  const uDrawFilter: Record<string, any> = { ...uncategorizedBase };
  const uFlowFilter: Record<string, any> = { ...uncategorizedBase };

  if (searchLower) {
    uDiagramFilter.name = { contains: searchLower, mode: "insensitive" };
    uNoteFilter.title = { contains: searchLower, mode: "insensitive" };
    uDrawFilter.title = { contains: searchLower, mode: "insensitive" };
    uFlowFilter.title = { contains: searchLower, mode: "insensitive" };
  }

  const [uDiagrams, uNotes, uDrawings, uFlowcharts] = await Promise.all([
    prisma?.diagram.findMany({ where: uDiagramFilter, orderBy: { createdAt: "desc" }, select: { id: true, uid: true, name: true, updatedAt: true, isDeleted: true, projectId: true } }) || Promise.resolve([]),
    prisma?.note.findMany({ where: uNoteFilter, orderBy: { createdAt: "desc" }, select: { id: true, uid: true, title: true, updatedAt: true, isDeleted: true, projectId: true } }) || Promise.resolve([]),
    prisma?.drawing.findMany({ where: uDrawFilter, orderBy: { createdAt: "desc" }, select: { id: true, uid: true, title: true, updatedAt: true, isDeleted: true, projectId: true } }) || Promise.resolve([]),
    prisma?.flowchart.findMany({ where: uFlowFilter, orderBy: { createdAt: "desc" }, select: { id: true, uid: true, title: true, updatedAt: true, isDeleted: true, projectId: true } }) || Promise.resolve([]),
  ]);

  const roles = await projectRolesFor(projects || [], userId);
  const projectsWithFiles = (projects || []).map((project: any) => ({
    ...project,
    accessRole: roles.get(Number(project.id)) ?? "owner",
    diagrams: [], notes: [], drawings: [], flowcharts: [],
    files_count: 0,
  }));

  return {
    data: projectsWithFiles,
    uncategorized: {
      diagrams: uDiagrams || [],
      notes: uNotes || [],
      drawings: uDrawings || [],
      flowcharts: uFlowcharts || [],
    },
    total: total || 0,
  };
}

/**
 * Projects a document dialog may target in the active workspace only. `canAddFiles` says whether a new or moved file
 * may go there, by the same rule the create request checks (BUG-056).
 */
export async function listSelectableProjects(userId: string) {
  const scope = currentTeamScope();
  const where = scope?.mode === "team"
    ? { teamId: scope.teamId, isDeleted: false }
    : { userId, teamId: null, isDeleted: false };

  const projects = await prisma?.project.findMany({
    where,
    select: { id: true, uid: true, name: true, userId: true, teamId: true, team: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
  }) || [];
  const roles = await projectRolesFor(projects, userId);
  return projects.map((project) => ({
    ...project,
    canAddFiles: canAddFilesRole(roles.get(Number(project.id)) ?? null, project.userId === userId),
  }));
}

// ── Create ──

export async function createProject(name: string, userId: string) {
  const scope = currentTeamScope();
  if (name.trim().toLowerCase() === "uncategorized") throw new Error("Uncategorized is reserved by the system");
  const project = await prisma?.project.create({
    data: { name, userId, uid: randomUUID(), ...(scope?.mode === "team" ? { teamId: scope.teamId } : {}) },
  });
  return project || null;
}

// ── Update ──

export async function updateProject(projectId: number, userId: string, name: string) {
  const project = await prisma?.project.findFirst({ where: { id: projectId, ...projectScopeWhere(userId) }, select: { id: true, name: true, userId: true, teamId: true } });
  if (project?.name.trim().toLowerCase() === "uncategorized" || name.trim().toLowerCase() === "uncategorized") return { success: false };
  // Only the creator renames a project, Team Managers included, until per-file roles exist (DATA-004).
  if (!project || (project.teamId && project.userId !== userId)) return { success: false };
  await prisma?.project.updateMany({
    where: { id: projectId, ...projectScopeWhere(userId) },
    data: { name },
  });
  return { success: true };
}

// ── Trash ──

/** Columns that are NULL in files of older versions count as "not in the Trash". DB Clients have no NULL there. */
const NOT_TRASHED = { OR: [{ isDeleted: false }, { isDeleted: null }] };

/** Every table with files of a Project. DB Clients exist only in the SQLite schema and belong to one user. */
function projectFileTables(projectId: number, userId: string, db: any = prisma): Array<{ table: any; where: Record<string, unknown>; active: Record<string, unknown> }> {
  return [
    ...[db.diagram, db.note, db.drawing, db.flowchart].map((table) => ({ table, where: { projectId }, active: NOT_TRASHED })),
    ...(isDesktopMode() ? [{ table: db.dbClient, where: { projectId, userId }, active: { isDeleted: false } }] : []),
  ];
}

/**
 * A Project goes to the Trash with the files that are in it at that moment, all with the same `deletedAt`. A file that
 * was deleted before keeps its own, so the Trash and a restore can tell the two apart (ERD-014.22).
 */
export async function softDeleteProject(projectId: number, userId: string) {
  const reason = await projectRefusal(projectId, userId);
  if (reason) return { success: false, reason };
  const data = { isDeleted: true, deletedAt: new Date() };
  await prisma?.$transaction([
    prisma.project.updateMany({ where: { id: projectId, ...NOT_TRASHED }, data }),
    ...projectFileTables(projectId, userId).map(({ table, where, active }) => table.updateMany({ where: { ...where, ...active }, data })),
  ]);
  return { success: true };
}

/** Brings a Project back with the files that were deleted with it, and no others. */
export async function restoreProject(projectId: number, userId: string) {
  const reason = await projectRefusal(projectId, userId);
  if (reason) return { success: false, reason };
  const project = await prisma?.project.findFirst({ where: { id: projectId, isDeleted: true }, select: { deletedAt: true } });
  if (!project) return { success: true };
  const back = { isDeleted: false, deletedAt: null };
  await prisma?.$transaction([
    prisma.project.updateMany({ where: { id: projectId }, data: back }),
    ...projectFileTables(projectId, userId).map(({ table, where }) => table.updateMany({ where: { ...where, isDeleted: true, deletedAt: project.deletedAt }, data: back })),
  ]);
  return { success: true };
}

type Outcome = { success: boolean; reason?: ProjectRefusal };
type ProjectRows = { diagrams: number[]; drawings: number[]; flowcharts: number[]; notes: Array<{ id: number; content?: string | null }> };

/** Deletes a Project with every file in it: all of it, or nothing when something fails. */
export async function permanentDeleteProject(projectId: number, userId: string): Promise<Outcome> {
  const reason = await projectRefusal(projectId, userId);
  if (reason) return { success: false, reason };
  if (!prisma) throw new Error("Database connection not available");
  await cleanUpAfter(await prisma.$transaction((tx) => deleteProjectRows(tx, projectId, userId), { timeout: 30_000 }), userId);
  return { success: true };
}

/**
 * The same for a Project in the Trash. One that was restored meanwhile stays with its files, and gets the answer of a
 * Project that does not exist. The files are checked again, because another member may have added one while it was back.
 */
export async function deleteTrashedProject(projectId: number, userId: string): Promise<Outcome> {
  if (!prisma) throw new Error("Database connection not available");
  const outcome = await prisma.$transaction(async (tx) => {
    const reason = await holdInTrash(tx.project, projectId) ? await projectRefusal(projectId, userId, tx) : "not_creator";
    return reason ? { reason } : { rows: await deleteProjectRows(tx, projectId, userId) };
  }, { timeout: 30_000 });
  if ("reason" in outcome) return { success: false, reason: outcome.reason };
  await cleanUpAfter(outcome.rows, userId);
  return { success: true };
}

async function deleteProjectRows(tx: Prisma.TransactionClient, projectId: number, userId: string): Promise<ProjectRows> {
  const where = { projectId };
  const ids = (rows: Array<{ id: number | bigint }>) => rows.map((row) => Number(row.id));
  const diagrams = ids(await tx.diagram.findMany({ where, select: { id: true } }));
  const notes: ProjectRows["notes"] = await tx.note.findMany({ where, select: { id: true, ...(isDesktopMode() ? { content: true } : {}) } });
  const drawings = ids(await tx.drawing.findMany({ where, select: { id: true } }));
  const flowcharts = ids(await tx.flowchart.findMany({ where, select: { id: true } }));
  const ofDiagrams = { diagramId: { in: diagrams } };
  if (diagrams.length > 0) {
    await tx.relationship.deleteMany({ where: ofDiagrams });
    await tx.column.deleteMany({ where: { entity: ofDiagrams } });
    await tx.entity.deleteMany({ where: ofDiagrams });
  }
  for (const { table, where: ofProject } of projectFileTables(projectId, userId, tx)) await table.deleteMany({ where: ofProject });
  await tx.project.deleteMany({ where: { id: projectId } });
  return { diagrams, notes, drawings, flowcharts };
}

/** What belongs to the deleted files outside their tables. */
async function cleanUpAfter({ diagrams, notes, drawings, flowcharts }: ProjectRows, userId: string) {
  await cleanUpDeleted(
    deleteDesktopImages(userId, notes.flatMap((note) => extractR2KeysFromContent(note.content ?? ""))),
    deleteEntityRevisions("diagrams", diagrams),
    deleteEntityRevisions("notes", notes.map((note) => Number(note.id))),
    deleteEntityRevisions("drawings", drawings),
    deleteEntityRevisions("flowcharts", flowcharts),
  );
}

// ── Siblings (AI context) ──

export async function getProjectSiblings(projectId: number, userId: string) {
  if (!prisma) throw new Error("Database connection not available");

  const project = await prisma.project.findFirst({ where: { id: projectId, ...projectScopeWhere(userId), isDeleted: false }, select: { id: true } });
  if (!project) return null;
  const [notes, diagrams, flowcharts] = await Promise.all([
    prisma.note.findMany({
      where: { projectId, isDeleted: false },
      select: { uid: true, title: true, content: true, updatedAt: true },
    }),
    prisma.diagram.findMany({
      where: { projectId, isDeleted: false, OR: [{ sourceType: null }, { sourceType: { not: "production_db" } }] },
      select: { id: true, uid: true, name: true, sourceType: true, updatedAt: true },
    }),
    prisma.flowchart.findMany({
      where: { projectId, isDeleted: false },
      select: { uid: true, title: true, data: true, updatedAt: true },
    }),
  ]);

  const diagramIds = diagrams.map(d => d.id);
  const entities = diagramIds.length > 0
    ? await prisma.entity.findMany({ where: { diagramId: { in: diagramIds } } })
    : [];
  const entityIds = entities.map(e => e.id);
  const columns = entityIds.length > 0
    ? await prisma.column.findMany({ where: { entityId: { in: entityIds } } })
    : [];

  const colsByEntity: Record<string, typeof columns> = {};
  for (const col of columns) {
    if (!colsByEntity[col.entityId!]) colsByEntity[col.entityId!] = [];
    colsByEntity[col.entityId!].push(col);
  }

  const diagramsWithEntities = diagrams.map(d => ({
    ...d,
    entities: entities
      .filter(e => e.diagramId === d.id)
      .map(e => ({
        ...e,
        columns: colsByEntity[e.id] || [],
      })),
  }));

  return { notes, diagrams: diagramsWithEntities, flowcharts };
}

// ── Summary (per-project doc counts) ──

export async function getProjectSummary(projectId: number, userId: string, includeDbClient = true) {
  if (!prisma) throw new Error("Database connection not available");

  const project = await prisma.project.findFirst({ where: { id: projectId, ...projectScopeWhere(userId), isDeleted: false }, select: { id: true } });
  if (!project) return null;
  const diagramWhere = { projectId, isDeleted: false, OR: [{ sourceType: { not: "production_db" } }, { sourceType: null }] };
  const [notes, diagrams, flowcharts, drawings, dbClients] = await Promise.all([
    prisma.note.count({ where: { projectId, isDeleted: false } }),
    prisma.diagram.count({ where: diagramWhere }),
    prisma.flowchart.count({ where: { projectId, isDeleted: false } }),
    prisma.drawing.count({ where: { projectId, isDeleted: false } }),
    includeDbClient && isDesktopMode()
      ? (prisma as any).dbClient.count({ where: { projectId, userId, isDeleted: false } })
      : Promise.resolve(0),
  ]);

  return { notes, diagrams, flowcharts, drawings, dbClients };
}

export async function listProjectFiles(projectId: number, userId: string, includeDbClient = true) {
  if (!prisma) throw new Error("Database connection not available");

  const project = await prisma.project.findFirst({ where: { id: projectId, ...projectScopeWhere(userId), isDeleted: false }, select: { id: true } });
  if (!project) return null;
  const where = { projectId, isDeleted: false };
  const [notes, diagrams, flowcharts, drawings, dbClients] = await Promise.all([
    prisma.note.findMany({ where, select: { id: true, uid: true, title: true, createdAt: true, updatedAt: true } }),
    prisma.diagram.findMany({ where: { ...where, OR: [{ sourceType: null }, { sourceType: { not: "production_db" } }] }, select: { id: true, uid: true, name: true, createdAt: true, updatedAt: true } }),
    prisma.flowchart.findMany({ where, select: { id: true, uid: true, title: true, createdAt: true, updatedAt: true } }),
    prisma.drawing.findMany({ where, select: { id: true, uid: true, title: true, createdAt: true, updatedAt: true } }),
    includeDbClient && isDesktopMode()
      ? (prisma as any).dbClient.findMany({ where, select: { id: true, uid: true, name: true, createdAt: true, updatedAt: true } })
      : Promise.resolve([]),
  ]);

  const files = [
    ...notes.map(file => ({ type: "notes", uid: String(file.uid ?? file.id), title: file.title, createdAt: file.createdAt, updatedAt: file.updatedAt })),
    ...diagrams.map(file => ({ type: "erd", uid: String(file.uid ?? file.id), title: file.name, createdAt: file.createdAt, updatedAt: file.updatedAt })),
    ...flowcharts.map(file => ({ type: "flowchart", uid: String(file.uid ?? file.id), title: file.title, createdAt: file.createdAt, updatedAt: file.updatedAt })),
    ...drawings.map(file => ({ type: "drawings", uid: String(file.uid ?? file.id), title: file.title, createdAt: file.createdAt, updatedAt: file.updatedAt })),
    ...(dbClients as any[]).map(file => ({ type: "db-client", uid: String(file.uid ?? file.id), title: file.name, createdAt: file.createdAt, updatedAt: file.updatedAt })),
  ];

  return { data: files.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) };
}
