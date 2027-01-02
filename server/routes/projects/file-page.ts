import { hasActiveCloudCapability } from "../../lib/cloud-capability.js";
import { isDesktopInstall, isDesktopMode } from "../../lib/config.js";
import { prisma } from "../../lib/prisma.js";
import { fileScopeWhere } from "../../lib/team-scope.js";
import * as notesService from "../notes/service.js";
import * as diagramsService from "../diagrams/service.js";
import * as flowchartsService from "../flowcharts/service.js";
import * as drawingsService from "../drawings/service.js";

export const PROJECT_FILE_TYPES = ["notes", "erd", "flowchart", "db-client", "drawings"] as const;
export type ProjectFileType = typeof PROJECT_FILE_TYPES[number];
const FILE_TYPE_CAPABILITY: Partial<Record<ProjectFileType, string>> = {
  notes: "notes", erd: "erd_builder", flowchart: "flowcharts", drawings: "drawings",
};

/** A Cloud Team plan may lack a feature; every other workspace has them all. */
async function hasFileType(fileType: ProjectFileType): Promise<boolean> {
  const capability = FILE_TYPE_CAPABILITY[fileType];
  return capability ? hasActiveCloudCapability(capability) : true;
}

/**
 * One page of a Project's files for the Project page tabs, the latest change first, plus the per-type counts.
 * Each type goes through its own list service, so per-user and Team visibility rules stay in one place.
 * `projectId` is a numeric Project id, or "null" for files without a Project.
 * shortcut: the All tab reads offset+limit rows of every type and merges them; move to one SQL UNION if Projects grow past a few thousand files.
 */
export async function listProjectFilePage(userId: string, params: {
  projectId: string;
  type: ProjectFileType | "all";
  limit: number;
  offset: number;
  q?: string;
  includeDbClient: boolean;
}) {
  if (!prisma) throw new Error("Database connection not available");
  const { projectId, type, limit, offset, q } = params;
  const isAll = type === "all";
  const sort = "updated" as const;
  const page = (fileType: ProjectFileType) =>
    isAll ? { limit: offset + limit, offset: 0 } : fileType === type ? { limit, offset } : { limit: 1, offset: 0 };

  const loaders: Record<ProjectFileType, () => Promise<{ data: any[]; total: number }>> = {
    notes: () => notesService.listNotes(userId, { ...page("notes"), projectId, q, sort }),
    erd: () => diagramsService.listDiagrams(userId, { ...page("erd"), projectId, q, sort, sourceType: "blank" }),
    flowchart: () => flowchartsService.listFlowcharts(userId, { ...page("flowchart"), projectId, q, sort }),
    drawings: () => drawingsService.listDrawings(userId, { ...page("drawings"), projectId, q, sort }),
    "db-client": async () => {
      if (!params.includeDbClient || !isDesktopMode()) return { data: [], total: 0 };
      const where: any = { userId, isDeleted: false, projectId: projectId === "null" ? null : Number(projectId) };
      if (q?.trim()) where.name = { contains: q.trim() };
      const { limit: take, offset: skip } = page("db-client");
      const [data, total] = await Promise.all([
        (prisma as any).dbClient.findMany({
          where, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], skip, take,
          select: { id: true, uid: true, name: true, projectId: true, userId: true, createdAt: true, updatedAt: true, project: { select: { id: true, uid: true, name: true } } },
        }),
        (prisma as any).dbClient.count({ where }),
      ]);
      return { data, total };
    },
  };

  // A Cloud Team plan without a feature hides its files here too, like the feature's own list API (403).
  const allowed = await Promise.all(PROJECT_FILE_TYPES.map(hasFileType));
  const locked = PROJECT_FILE_TYPES.filter((_, index) => !allowed[index]);
  const results = await Promise.all(PROJECT_FILE_TYPES.map((fileType, index) =>
    allowed[index] ? loaders[fileType]() : Promise.resolve({ data: [] as any[], total: 0 })));
  const counts = Object.fromEntries(PROJECT_FILE_TYPES.map((fileType, index) => [fileType, results[index].total])) as Record<ProjectFileType, number>;
  const rows = PROJECT_FILE_TYPES.flatMap((fileType, index) =>
    isAll || fileType === type ? results[index].data.map((file: any) => ({ ...file, type: fileType })) : []);

  if (!isAll) return { data: rows, total: counts[type], counts, locked };
  // The same order as each list, where a file without a time of change comes last.
  rows.sort((a, b) => new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime());
  return {
    data: rows.slice(offset, offset + limit),
    total: Object.values(counts).reduce((sum, count) => sum + count, 0),
    counts,
    locked,
  };
}

export interface ProjectFileCount { files: number; updatedAt: Date | null }

/**
 * How many files each Project in the active workspace has and when the last one changed, by Project id, with "null" for
 * the files without one. It counts what the Project page lists, so both show the same number.
 */
export async function countProjectFiles(userId: string): Promise<Record<string, ProjectFileCount>> {
  if (!prisma) throw new Error("Database connection not available");
  const db = prisma as any;
  const where = { AND: [fileScopeWhere(userId), { isDeleted: false }, { OR: [{ projectId: null }, { project: { isDeleted: false } }] }] };
  const ownErds = { AND: [...where.AND, { OR: [{ sourceType: null }, { sourceType: { not: "production_db" } }] }] };
  const count = (model: any, filter: object = where) => model.groupBy({ by: ["projectId"], where: filter, _count: { _all: true }, _max: { updatedAt: true } });
  const queries: Record<ProjectFileType, () => Promise<Array<{ projectId: number | null; _count: { _all: number }; _max: { updatedAt: Date | null } }>>> = {
    notes: () => count(db.note),
    erd: () => count(db.diagram, ownErds),
    flowchart: () => count(db.flowchart),
    drawings: () => count(db.drawing),
    "db-client": async () => (isDesktopInstall() ? count(db.dbClient) : []),
  };
  const allowed = await Promise.all(PROJECT_FILE_TYPES.map(hasFileType));
  const groups = await Promise.all(PROJECT_FILE_TYPES.filter((_, index) => allowed[index]).map(fileType => queries[fileType]()));
  const counts: Record<string, ProjectFileCount> = {};
  for (const { projectId, _count, _max } of groups.flat()) {
    const count = counts[String(projectId)] ??= { files: 0, updatedAt: null };
    count.files += _count._all;
    if (_max.updatedAt && (!count.updatedAt || _max.updatedAt > count.updatedAt)) count.updatedAt = _max.updatedAt;
  }
  return counts;
}
