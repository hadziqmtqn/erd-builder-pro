import { prisma } from "./prisma.js";
import type { StorageScopeType } from "./storage-usage.js";

/** Which files and stored versions use the images of a workspace (ERD-014.11). */

type Scope = { type: StorageScopeType; id: string };
export type FileKind = "notes" | "drawings";
export type Uses = Record<FileKind, Set<number>>;
type References = { uses: Map<string, Uses>; inVersions: Set<string> };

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
export async function filesUsing(keys: string[]): Promise<Map<string, Uses>> {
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
export async function keysInVersions(keys: string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const rows: Array<{ found: string }> = await (prisma as any).$queryRawUnsafe(`
    SELECT DISTINCT m[1] AS found FROM "entity_changes" c CROSS JOIN LATERAL regexp_matches(c."changes", $1, 'g') AS m
     WHERE c."entity_type" IN ('notes', 'note', 'drawings', 'drawing') AND c."changes" LIKE ANY($2::text[])`,
  KEY_PATTERN, folderPatterns(keys));
  const keysIn = keyFinder(keys);
  return new Set(rows.flatMap(({ found }) => keysIn(found)));
}

async function findReferences(live: string[]): Promise<References> {
  const uses = await filesUsing(live);
  return { uses, inVersions: await keysInVersions(live.filter((key) => !uses.has(key))) };
}

const REUSE_MS = 30 * 1000;
const kept = new Map<string, { at: number; live: Set<string>; found: Promise<References> }>();
const idOf = (scope: Scope) => `${scope.type}:${scope.id}`;

/** What uses these images at this moment. It is kept for `recentReferences`. */
export async function freshReferences(scope: Scope, live: string[]): Promise<References> {
  const now = Date.now();
  for (const [id, { at }] of kept) if (now - at > REUSE_MS) kept.delete(id);
  const entry = { at: now, live: new Set(live), found: findReferences(live) };
  // Kept before the answer is there, so a delete or restore in the meantime makes it forgotten too.
  kept.set(idOf(scope), entry);
  try {
    return await entry.found;
  } catch (err) {
    if (kept.get(idOf(scope)) === entry) kept.delete(idOf(scope));
    throw err;
  }
}

/**
 * Finding the references reads the files of every workspace, so the next page and a search use what the first page found
 * a moment ago. An image that was not looked for then, such as one that is back from Deleted, makes it look again.
 */
export async function recentReferences(scope: Scope, live: string[]): Promise<References> {
  const last = kept.get(idOf(scope));
  const isEnough = last && Date.now() - last.at <= REUSE_MS && live.every((key) => last.live.has(key));
  return isEnough ? last.found : freshReferences(scope, live);
}

/** Call this or `forgetReferencesOf` after every delete and restore of an image. */
export const forgetReferences = (scope: Scope): void => { kept.delete(idOf(scope)); };
export function forgetReferencesOf(key: string): void {
  for (const [id, { live }] of kept) if (live.has(key)) kept.delete(id);
}
