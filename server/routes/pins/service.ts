import { hasActiveCloudCapability } from "../../lib/cloud-capability.js";
import { isDesktopInstall } from "../../lib/config.js";
import { prisma } from "../../lib/prisma.js";
import { fileIdentifierWhere, fileScopeWhere } from "../../lib/team-scope.js";

/**
 * ERD-014.5 pinned files: each user's own list, never shown to a teammate. A pin is no proof of access. Every request
 * asks again whether the user may open the file in the active workspace, and a file that is out of reach (another Team,
 * the Trash, a feature the plan lacks) is left out without a word. Its pin stays, so it is back when the file is.
 */
const KINDS = {
  notes: { relation: "note", name: "title", capability: "notes" },
  erd: { relation: "diagram", name: "name", capability: "erd_builder" },
  flowchart: { relation: "flowchart", name: "title", capability: "flowcharts" },
  drawings: { relation: "drawing", name: "title", capability: "drawings" },
  "db-client": { relation: "dbClient", name: "name", capability: null },
} as const;
export type PinType = keyof typeof KINDS;
const PIN_TYPES = Object.keys(KINDS) as PinType[];

export const isPinType = (value: string): value is PinType => Object.hasOwn(KINDS, value);

/** The legacy Supabase client has no pinned_files table. */
const pinStore = () => (prisma as any)?.pinnedFile ?? null;
export const canPinFiles = (): boolean => pinStore() !== null;

const hasKind = async (type: PinType): Promise<boolean> => {
  const { capability } = KINDS[type];
  return capability ? hasActiveCloudCapability(capability) : isDesktopInstall();
};

/** A file the user can open now: outside the Trash, like its Project, and not the hidden ERD of a database connection. */
function openWhere(type: PinType): Record<string, unknown>[] {
  return [
    { isDeleted: false },
    { OR: [{ projectId: null }, { project: { isDeleted: false } }] },
    ...(type === "erd" ? [{ OR: [{ sourceType: null }, { sourceType: { not: "production_db" } }] }] : []),
  ];
}

const fileSelect = (type: PinType) => ({
  id: true, uid: true, [KINDS[type].name]: true, userId: true, projectId: true, project: { select: { name: true } },
});

const present = (type: PinType, file: any) => ({
  type,
  id: file.id,
  uid: String(file.uid ?? file.id),
  title: file[KINDS[type].name],
  userId: file.userId,
  projectId: file.projectId,
  projectName: file.project?.name ?? null,
});
export type PinnedFile = ReturnType<typeof present>;

/** The pins of one user that can be opened in the active workspace, in the order in which they were pinned. */
export async function listPins(userId: string): Promise<PinnedFile[]> {
  const allowed = await Promise.all(PIN_TYPES.map(hasKind));
  const types = PIN_TYPES.filter((_, index) => allowed[index]);
  // Prisma refuses a query that selects nothing.
  if (types.length === 0) return [];
  const rows: any[] = await pinStore().findMany({
    where: { userId, OR: types.map(type => ({ [KINDS[type].relation]: { AND: [fileScopeWhere(userId), ...openWhere(type)] } })) },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: Object.fromEntries(types.map(type => [KINDS[type].relation, { select: fileSelect(type) }])),
  });
  return rows.flatMap(row => types.flatMap(type => (row[KINDS[type].relation] ? [present(type, row[KINDS[type].relation])] : [])));
}

/** Null for a file that is missing and for one the user may not open, so that the answer does not tell which it is. */
export async function pinFile(type: PinType, identifier: string, userId: string): Promise<PinnedFile | null> {
  if (!await hasKind(type)) return null;
  const { relation } = KINDS[type];
  const file = await (prisma as any)[relation].findFirst({
    where: { AND: [fileIdentifierWhere(identifier, userId), ...openWhere(type)] },
    select: fileSelect(type),
  });
  if (!file) return null;
  const pin = { [`${relation}Id`]: file.id, userId };
  await pinStore().upsert({ where: { [`${relation}Id_userId`]: pin }, create: pin, update: {} })
    // Two requests at once, such as from two tabs: the other one just pinned it.
    .catch((error: { code?: string }) => { if (error?.code !== "P2002") throw error; });
  return present(type, file);
}

/** Only ever touches the user's own pins, and says the same whether there was one or not. */
export async function unpinFile(type: PinType, identifier: string, userId: string): Promise<void> {
  if (type === "db-client" && !isDesktopInstall()) return;
  const id = Number(identifier);
  await pinStore().deleteMany({
    where: { userId, [KINDS[type].relation]: { OR: [{ uid: identifier }, ...(Number.isInteger(id) ? [{ id }] : [])] } },
  });
}
