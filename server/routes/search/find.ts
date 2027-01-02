import { activeCloudCapabilities } from "../../lib/cloud-capability.js";
import { isDesktopMode } from "../../lib/config.js";
import { prisma } from "../../lib/prisma.js";
import { fileScopeWhere, projectScopeWhere } from "../../lib/team-scope.js";
import { BEFORE_A_WORD, nameRank } from "../../../shared/name-match.js";

/** The names of the types in an answer; "workspace" is a Project. */
export const SEARCH_TYPES = ["erd", "notes", "flowchart", "drawings", "db-client", "workspace"] as const;
export type SearchType = typeof SEARCH_TYPES[number];
type FileType = Exclude<SearchType, "workspace">;

const FILES: Record<FileType, { model: string; field: "name" | "title"; capability?: string; where?: object }> = {
  erd: {
    model: "diagram", field: "name", capability: "erd_builder",
    where: { OR: [{ sourceType: null }, { sourceType: { not: "production_db" } }] },
  },
  notes: { model: "note", field: "title", capability: "notes" },
  flowchart: { model: "flowchart", field: "title", capability: "flowcharts" },
  drawings: { model: "drawing", field: "title", capability: "drawings" },
  "db-client": { model: "dbClient", field: "name" },
};

/** With every type together only the best few show; one type on its own fills the list. */
const LIMIT = { files: 6, projects: 5, oneType: 20, recent: 10 } as const;
/** SQLite reads `_` and `%` as wildcards and cannot escape them, so it gives more rows, and those that do not fit are left out here. */
const SQLITE_ROWS = 50;

type Row = { id: number; uid?: string | null; updatedAt: Date | null; [key: string]: any };
type Find = (args: { where: object; orderBy: object; take: number; select: object }) => Promise<Row[]>;
interface Source { type: SearchType; field: "name" | "title"; scope: object; select: object; find: Find }

const NOT_DELETED = { isDeleted: false };
const latestFirst = (a: Row, b: Row) => (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0);

/** Where a name can have the text, the best place first. Each one also finds what the places before it found. */
function places(field: string, query: string): object[] {
  const like = (how: "startsWith" | "contains", text: string) => ({
    [field]: isDesktopMode() ? { [how]: text } : { [how]: text.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" },
  });
  return [like("startsWith", query), { OR: BEFORE_A_WORD.map(before => like("contains", before + query)) }, like("contains", query)];
}

/** The best `limit` rows of all sources together. The database sorts and limits; a worse place is only asked for when rows are missing. */
async function findBest(sources: Source[], query: string, limit: number) {
  const found = new Map<string, { source: Source; row: Row }>();
  const look = async (where: (source: Source) => object, fits: (name: string) => boolean, take: number) => {
    const lists = await Promise.all(sources.map(async source => {
      const rows = await source.find({ where: { AND: [source.scope, where(source)] }, orderBy: { updatedAt: "desc" }, take, select: source.select });
      return rows.filter(row => fits(row[source.field] ?? "")).map(row => ({ source, row }));
    }));
    for (const item of lists.flat().sort((a, b) => latestFirst(a.row, b.row))) {
      const key = `${item.source.type}:${item.row.id}`;
      if (!found.has(key)) found.set(key, item);
    }
  };
  if (!query) await look(() => ({}), () => true, limit);
  for (let place = 0; query && place < 3 && found.size < limit; place += 1) {
    const fits = (name: string) => { const rank = nameRank(name, query); return rank >= 0 && rank <= place; };
    await look(source => places(source.field, query)[place], isDesktopMode() ? fits : () => true, isDesktopMode() ? SQLITE_ROWS : limit);
  }
  return [...found.values()].slice(0, limit);
}

/** The files that the user may open in the workspace of this request: not in the Trash, and of a type that its plan includes. */
async function fileSources(userId: string, types: readonly SearchType[]): Promise<Source[]> {
  const hasCapability = await activeCloudCapabilities();
  return types.flatMap(type => {
    if (type === "workspace" || (type === "db-client" && !isDesktopMode())) return [];
    const { model, field, capability, where } = FILES[type];
    if (capability && !hasCapability(capability)) return [];
    return [{
      type, field,
      scope: { AND: [NOT_DELETED, fileScopeWhere(userId), { OR: [{ projectId: null }, { project: NOT_DELETED }] }, where ?? {}] },
      select: { id: true, uid: true, [field]: true, updatedAt: true, project: { select: { id: true, uid: true, name: true } } },
      find: args => (prisma as any)[model].findMany(args),
    }];
  });
}

async function findProjects(userId: string, query: string, limit: number) {
  const counted = (await fileSources(userId, SEARCH_TYPES)).map(({ type }) => FILES[type as FileType]);
  const relations = counted.map(({ model, where }) => [`${model}s`, { where: { ...NOT_DELETED, ...where } }]);
  const found = await findBest([{
    type: "workspace", field: "name",
    scope: { AND: [NOT_DELETED, projectScopeWhere(userId)] },
    select: { id: true, uid: true, name: true, updatedAt: true, ...(relations.length && { _count: { select: Object.fromEntries(relations) } }) },
    find: args => (prisma as any).project.findMany(args),
  }], query, limit);
  return found.map(({ row: { _count, ...project } }) => ({
    ...project, name: project.name as string, type: "workspace" as const,
    fileCount: Object.values((_count ?? {}) as Record<string, number>).reduce((sum, count) => sum + count, 0),
  }));
}

/**
 * The files and Projects whose name has `query`, the best first, or without a query the ones that changed last.
 * Only what the user may open in the workspace of this request: an answer never tells that something else exists.
 */
export async function findByName(userId: string, query: string, type?: SearchType) {
  if (!prisma) return [];
  const fileLimit = !query ? LIMIT.recent : type ? LIMIT.oneType : LIMIT.files;
  const files = type === "workspace" ? [] : await fileSources(userId, type ? [type] : SEARCH_TYPES)
    .then(sources => findBest(sources, query, fileLimit));
  const hasProjects = type === "workspace" || (!type && query);
  const projects = hasProjects ? await findProjects(userId, query, type ? LIMIT.oneType : LIMIT.projects) : [];
  return [
    ...files.map(({ source, row }) => ({
      id: row.id, uid: row.uid, type: source.type, name: row[source.field] as string, workspace: row.project, updatedAt: row.updatedAt,
    })),
    ...projects,
  ];
}
