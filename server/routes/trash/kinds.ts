import { activeCloudCapabilities } from "../../lib/cloud-capability.js";
import { isDesktopMode } from "../../lib/config.js";
import { prisma } from "../../lib/prisma.js";

/** The files that the Trash can hold, by the names that pins and search use as well (ERD-014.22). */
export const FILE_KINDS = {
  erd: { model: "diagram", name: "name", capability: "erd_builder", notice: "diagram", history: "diagrams" },
  notes: { model: "note", name: "title", capability: "notes", notice: "note", history: "notes" },
  flowchart: { model: "flowchart", name: "title", capability: "flowcharts", notice: "flowchart", history: "flowcharts" },
  drawings: { model: "drawing", name: "title", capability: "drawings", notice: "drawing", history: "drawings" },
  "db-client": { model: "dbClient", name: "name", capability: null, notice: null, history: null },
} as const;

export type FileKind = keyof typeof FILE_KINDS;
export type TrashType = FileKind | "project";
export type ItemRef = { type: TrashType; id: number };

export const ALL_KINDS = Object.keys(FILE_KINDS) as FileKind[];
export const TRASH_TYPES = ["project", ...ALL_KINDS] as const;

/** Inside a transaction, pass its client: a Prisma client has one property per table. */
export const tableOf = (type: TrashType, client: any = prisma): any => client[type === "project" ? "project" : FILE_KINDS[type].model];

/** DB Clients exist only in the SQLite schema. */
export const storedKinds = (): FileKind[] => ALL_KINDS.filter((kind) => kind !== "db-client" || isDesktopMode());

/** The kinds that the plan of the active workspace has. A file of another kind is not shown, and so never deleted here. */
export async function visibleKinds(): Promise<FileKind[]> {
  const allowed = await activeCloudCapabilities();
  return storedKinds().filter((kind) => {
    const { capability } = FILE_KINDS[kind];
    return capability === null || allowed(capability);
  });
}

/** The hidden ERD of a database connection is no file of its own. Its type is NULL in files of older versions. */
export const isFileWhere = (kind: FileKind): Record<string, unknown>[] =>
  kind === "erd" ? [{ OR: [{ sourceType: null }, { sourceType: { not: "production_db" } }] }] : [];

/** softDeleteProject gives a Project and the files that go with it the same moment, so that is what ties them together. */
export const sameMoment = (a: Date | null, b: Date | null): boolean => (a?.getTime() ?? null) === (b?.getTime() ?? null);
