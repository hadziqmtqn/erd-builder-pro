import { prisma } from "./prisma.js";
import { buildS3Client, generateSignedUrl, getEnvStorageConfig } from "./storage.js";
import { StorageQuotaError, UNREFERENCED_COUNT_DAYS, lockScope, scopeUsage, storageLimitBytes, type StorageScopeType } from "./storage-usage.js";
import { fileScopeWhere } from "./team-scope.js";

/**
 * The Library of one workspace (CLD-010 Q15, ERD-014.11). Whether an image is used is read from the files at that
 * moment, because the nightly cleanup marks unused images only once a day.
 */

type Scope = { type: StorageScopeType; id: string };
type FileKind = "notes" | "drawings";
type Uses = Record<FileKind, Set<number>>;
type StoredImage = {
  key: string; feature: string; mimeType: string; bytes: number; status: "committed" | "deleted"; documentUid: string | null;
  uploadedBy: string | null; createdAt: Date; deletedAt: Date | null; unreferencedSince: Date | null;
};
export type LibraryStatus = "in_use" | "unused" | "deleted";
type LibraryImage = StoredImage & { state: LibraryStatus; uses: Uses | null };

const DAY_MS = 24 * 60 * 60 * 1000;
/** A new image counts as used for this long, because the file that it was added to may not be saved yet. */
const NEW_IMAGE_MS = 10 * 60 * 1000;
const PREVIEW_SECONDS = 900;
/** The pattern of the nightly cleanup (`STORAGE_KEY_PATTERN`) for PostgreSQL. */
const KEY_PATTERN = String.raw`erd-builder-pro/[^?#"'\s<>\\)]+`;

/** LIKE patterns for the folders of these keys, so that only files with an image of this workspace are searched. */
function folderPatterns(keys: string[]): string[] {
  const folders = new Set(keys.map((key) => key.slice(0, key.lastIndexOf("/") + 1)));
  return [...folders].map((folder) => `%${folder.replace(/[\\%_]/g, "\\$&")}%`);
}

/** Finds the keys that a text holds, as the check before a delete does: a key also counts when more text follows it. */
function keyFinder(keys: string[]): (found: string) => string[] {
  const known = new Set(keys);
  const more = new Map<string, string[]>();
  return (found) => {
    if (known.has(found)) return [found];
    if (!more.has(found)) more.set(found, keys.filter((key) => found.startsWith(key)));
    return more.get(found)!;
  };
}

/** The Notes and Drawings of every workspace, those in the Trash too, that use each key. */
async function filesUsing(keys: string[]): Promise<Map<string, Uses>> {
  const uses = new Map<string, Uses>();
  if (keys.length === 0) return uses;
  const rows: Array<{ kind: FileKind; id: number; found: string }> = await (prisma as any).$queryRawUnsafe(`
    SELECT DISTINCT 'notes' AS kind, n."id", m[1] AS found FROM "notes" n CROSS JOIN LATERAL regexp_matches(n."content", $1, 'g') AS m WHERE n."content" LIKE ANY($2::text[])
    UNION ALL
    SELECT DISTINCT 'drawings', d."id", m[1] FROM "drawings" d CROSS JOIN LATERAL regexp_matches(d."data", $1, 'g') AS m WHERE d."data" LIKE ANY($2::text[])`,
  KEY_PATTERN, folderPatterns(keys));
  const keysIn = keyFinder(keys);
  for (const { kind, id, found } of rows) {
    for (const key of keysIn(found)) {
      if (!uses.has(key)) uses.set(key, { notes: new Set(), drawings: new Set() });
      uses.get(key)![kind].add(Number(id));
    }
  }
  return uses;
}

/** The keys that a stored version of a file still holds: restoring that version has to bring its images back (H1, Q20). */
async function keysInVersions(keys: string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const rows: Array<{ found: string }> = await (prisma as any).$queryRawUnsafe(`
    SELECT DISTINCT m[1] AS found FROM "entity_changes" c CROSS JOIN LATERAL regexp_matches(c."changes", $1, 'g') AS m
     WHERE c."entity_type" IN ('notes', 'note', 'drawings', 'drawing') AND c."changes" LIKE ANY($2::text[])`,
  KEY_PATTERN, folderPatterns(keys));
  const keysIn = keyFinder(keys);
  return new Set(rows.flatMap(({ found }) => keysIn(found)));
}

type References = { uses: Map<string, Uses>; inVersions: Set<string> };

async function findReferences(live: string[]): Promise<References> {
  const uses = await filesUsing(live);
  return { uses, inVersions: await keysInVersions(live.filter((key) => !uses.has(key))) };
}

const REUSE_MS = 30 * 1000;
const lastReferences = new Map<string, { at: number; found: References }>();

/**
 * Finding the references reads the files of every workspace, so the next page and a search use what the first page found
 * a moment ago. What is deleted or restored is always read again, and a delete never uses this.
 */
async function recentReferences(scope: Scope, live: string[], mayReuse: boolean): Promise<References> {
  const now = Date.now();
  for (const [id, { at }] of lastReferences) if (now - at > REUSE_MS) lastReferences.delete(id);
  const id = `${scope.type}:${scope.id}`;
  const last = mayReuse ? lastReferences.get(id) : undefined;
  if (last) return last.found;
  const found = await findReferences(live);
  lastReferences.set(id, { at: now, found });
  return found;
}

/** Every image of the workspace with what it is now. */
async function imagesOf(scope: Scope, references: (live: string[]) => Promise<References> = findReferences): Promise<LibraryImage[]> {
  const rows: StoredImage[] = await (prisma as any).storageObject.findMany({
    where: { scopeType: scope.type, scopeId: scope.id, status: { in: ["committed", "deleted"] } },
    select: { key: true, feature: true, mimeType: true, bytes: true, status: true, documentUid: true, uploadedBy: true, createdAt: true, deletedAt: true, unreferencedSince: true },
  });
  const live = rows.filter((row) => row.status === "committed").map((row) => row.key);
  const { uses, inVersions } = await references(live);
  const newSince = Date.now() - NEW_IMAGE_MS;
  return rows.map((row) => {
    const isUsed = uses.has(row.key) || inVersions.has(row.key) || row.createdAt.getTime() > newSince;
    return { ...row, uses: uses.get(row.key) ?? null, state: row.status === "deleted" ? "deleted" : isUsed ? "in_use" : "unused" };
  });
}

export type LibrarySummary = { all: number; in_use: number; unused: number; deleted: number; unused_bytes: number };

function summaryOf(images: LibraryImage[]): LibrarySummary {
  const count = (state: LibraryStatus) => images.filter((image) => image.state === state).length;
  // An image that nobody has used for a week no longer counts toward storage, so deleting it frees nothing.
  const countedSince = Date.now() - UNREFERENCED_COUNT_DAYS * DAY_MS;
  const counted = images.filter((image) => image.state === "unused" && (!image.unreferencedSince || image.unreferencedSince.getTime() > countedSince));
  const deleted = count("deleted");
  return { all: images.length - deleted, in_use: count("in_use"), unused: count("unused"), deleted, unused_bytes: counted.reduce((sum, image) => sum + image.bytes, 0) };
}

export const librarySummary = async (scope: Scope): Promise<LibrarySummary> => summaryOf(await imagesOf(scope));

type NamedFile = { type: FileKind; uid: string; title: string; is_deleted: boolean };

/**
 * The files that may be named: only those that the user can open in the active workspace (BUG-225). `uids` holds what
 * the browser sent at the upload, so it is never proof of anything.
 */
async function namedFiles(userId: string, images: LibraryImage[]) {
  const uids = [...new Set(images.map((image) => image.documentUid).filter(Boolean))];
  const load = async (kind: FileKind, model: any) => {
    const ids = [...new Set(images.flatMap((image) => [...(image.uses?.[kind] ?? [])]))];
    const rows = await model.findMany({ where: { AND: [{ OR: [{ id: { in: ids } }, { uid: { in: uids } }] }, fileScopeWhere(userId)] }, select: { id: true, uid: true, title: true, isDeleted: true } });
    return rows.map((row: any) => ({ id: Number(row.id), file: { type: kind, uid: row.uid ?? String(row.id), title: row.title || "Untitled", is_deleted: Boolean(row.isDeleted) } as NamedFile }));
  };
  const files = { notes: await load("notes", (prisma as any).note), drawings: await load("drawings", (prisma as any).drawing) };
  const byId = { notes: new Map<number, NamedFile>(files.notes.map((row: any) => [row.id, row.file])), drawings: new Map<number, NamedFile>(files.drawings.map((row: any) => [row.id, row.file])) };
  const byUid = new Map<string, NamedFile>([...files.notes, ...files.drawings].map((row: any) => [row.file.uid, row.file]));
  return (image: LibraryImage) => {
    const from = image.documentUid ? byUid.get(image.documentUid) ?? null : null;
    const users = (["notes", "drawings"] as const).flatMap((kind) => [...(image.uses?.[kind] ?? [])].map((id) => byId[kind].get(id))).filter((file): file is NamedFile => file !== undefined);
    // The file that it was added to first, then by name; files in the Trash last.
    const place = (file: NamedFile) => (file.is_deleted ? 2 : 0) + (file.uid === from?.uid ? 0 : 1);
    return { from, files: users.sort((a, b) => place(a) - place(b) || a.title.localeCompare(b.title)) };
  };
}

export type LibraryQuery = { tab: "all" | LibraryStatus; sort: "size" | "date"; q: string; take: number; skip: number };

/** One page of the Library. The numbers on the tabs are for the whole workspace, whatever is searched for. */
export async function listLibrary(scope: Scope, userId: string, isManager: boolean, query: LibraryQuery) {
  const images = await imagesOf(scope, (live) => recentReferences(scope, live, query.skip > 0 || query.q !== ""));
  const inTab = images.filter((image) => query.tab === "all" ? image.state !== "deleted" : image.state === query.tab);
  const uploaderIds = [...new Set(inTab.map((image) => image.uploadedBy).filter(Boolean))];
  const uploaders = uploaderIds.length ? await (prisma as any).user.findMany({ where: { id: { in: uploaderIds } }, select: { id: true, name: true, email: true } }) : [];
  const names = new Map<string, string>(uploaders.map((user: any) => [user.id, user.name || user.email]));
  const filesOf = await namedFiles(userId, inTab);
  const text = query.q.toLowerCase();
  const found = inTab.map((image) => ({ image, by: image.uploadedBy ? names.get(image.uploadedBy) ?? null : null, ...filesOf(image) }))
    .filter(({ by, from, files }) => !text || [by, from?.title, ...files.map((file) => file.title)].some((value) => value?.toLowerCase().includes(text)))
    .sort((a, b) => (query.sort === "size" ? b.image.bytes - a.image.bytes : 0) || b.image.createdAt.getTime() - a.image.createdAt.getTime() || a.image.key.localeCompare(b.image.key));
  const items = await Promise.all(found.slice(query.skip, query.skip + query.take).map(async ({ image, by, from, files }) => {
    const mayChange = isManager || image.uploadedBy === userId;
    return {
      key: image.key,
      feature: image.feature,
      mime_type: image.mimeType,
      bytes: image.bytes,
      status: image.state,
      files,
      from,
      uploaded_by_name: by,
      is_own: image.uploadedBy === userId,
      created_at: image.createdAt,
      deleted_at: image.deletedAt,
      can_delete: mayChange && image.state === "unused",
      can_restore: mayChange && image.state === "deleted",
      preview_url: mayChange && image.state === "deleted" ? await previewUrl(image.key) : null,
    };
  }));
  return { total: found.length, counts: summaryOf(images), items };
}

/** `/api/serve` no longer gives out a deleted image, but whoever may restore it has to see what it is. Nobody else gets the link. */
async function previewUrl(key: string): Promise<string | null> {
  const config = getEnvStorageConfig();
  const s3 = config && buildS3Client(config);
  return s3 ? generateSignedUrl(s3 as any, config, key, PREVIEW_SECONDS).catch(() => null) : null;
}

/** Deletes every image that nothing uses at this moment. The answer names the moment, which takes the whole delete back. */
export async function deleteUnused(scope: Scope): Promise<{ deleted: number; bytes: number; deletedAt: Date }> {
  const images = (await imagesOf(scope)).filter((image) => image.state === "unused");
  const deletedAt = new Date();
  const keys = images.map((image) => image.key);
  const ours = { scopeType: scope.type, scopeId: scope.id, key: { in: keys } };
  await (prisma as any).storageObject.updateMany({ where: { ...ours, status: "committed" }, data: { status: "deleted", deletedAt, unreferencedSince: deletedAt } });
  // A file that was saved between the check and the delete may use one of them again.
  const usedAgain = new Set([...(await filesUsing(keys)).keys(), ...await keysInVersions(keys)]);
  if (usedAgain.size) {
    await (prisma as any).storageObject.updateMany({ where: { ...ours, key: { in: [...usedAgain] }, status: "deleted", deletedAt }, data: { status: "committed", deletedAt: null, unreferencedSince: null } });
  }
  const gone = images.filter((image) => !usedAgain.has(image.key));
  return { deleted: gone.length, bytes: summaryOf(gone).unused_bytes, deletedAt };
}

/** Takes back what `deleteUnused` deleted at this moment. Like a new upload, it has to fit the limit. */
export async function restoreDeletedAt(scope: Scope, deletedAt: Date): Promise<number> {
  return (prisma as any).$transaction(async (db: any) => {
    const where = { scopeType: scope.type, scopeId: scope.id, status: "deleted", deletedAt };
    const limit = await storageLimitBytes(scope, db);
    if (limit !== null) {
      await lockScope(db, scope);
      const [usage, batch] = await Promise.all([scopeUsage(scope, db), db.storageObject.aggregate({ where, _sum: { bytes: true } })]);
      if (usage.usedBytes + Number(batch._sum.bytes ?? 0) > limit) throw new StorageQuotaError(usage.usedBytes, limit);
    }
    return (await db.storageObject.updateMany({ where, data: { status: "committed", deletedAt: null, unreferencedSince: new Date() } })).count;
  });
}
