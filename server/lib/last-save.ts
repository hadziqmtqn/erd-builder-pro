import { isDesktopMode, isLocalPostgres } from "./config.js";

/**
 * Names one save of a file (BUG-208). `series` is an unbroken series of saves from one browser, each made on top of the
 * one before it, and `at` orders them. When the answer to a save is lost, the browser sends its draft again, based on the
 * version before that save. The name tells the server that the newer version is not someone else's.
 */
export interface SaveId { series: string; at: number }

export function parseSaveId(value: unknown): SaveId | undefined {
  const { series, at } = (value ?? {}) as Partial<SaveId>;
  return typeof series === "string" && /^[\w-]{1,80}$/.test(series) && Number.isSafeInteger(at) && at! >= 0 ? { series, at: at! } : undefined;
}

/** The Supabase schema has no `last_save` column, and there a trigger raises the version with every update. */
export const keepsLastSave = () => isDesktopMode() || isLocalPostgres();

/**
 * The column to write together with `version`. It repeats that version, so a write that does not know the column makes it
 * out of date. An ERD is saved in several steps: until the last one, `writingSince` says when the newest one began.
 */
export function lastSave(version: number, saveId: SaveId | undefined, writingSince?: number): { lastSave?: string | null } {
  if (!keepsLastSave()) return {};
  return { lastSave: saveId ? [version, saveId.series, saveId.at, writingSince ?? ""].join(":") : null };
}

export const versionAndLastSave = () => ({ version: true, ...(keepsLastSave() && { lastSave: true }) });

/** After this long without a step, an unfinished ERD save gives way. If it still runs, it writes nothing more. */
const WRITING_MS = 60_000;

/** Whether the current version was made, or is being made, by a save of this series. */
export function isOwnVersion(file: { version: number | null; lastSave?: string | null }, saveId: SaveId | undefined): boolean {
  const [version, series] = file.lastSave?.split(":") ?? [];
  return series !== undefined && series === saveId?.series && Number(version) === file.version;
}

/**
 * What a save finds in a file that no longer has the version it is based on:
 * - `stored`: this very save. Only its answer was lost.
 * - `continues`: an earlier save of its own series, so it belongs on top of that one.
 * - `writing`: a save of its own series that is still being written. It has to be sent again later.
 * - `conflict`: anything else, a newer save of its own series included. Writing would overwrite what is there.
 *
 * A version older than `base` was not made by a save: the database was restored from a backup. The save that made that
 * version may well be of the same series, but what is on screen is not what was restored.
 */
export function compareWithLastSave(file: { version: number | null; lastSave?: string | null }, saveId: SaveId | undefined, base: number | undefined): "stored" | "continues" | "writing" | "conflict" {
  if (base !== undefined && (file.version ?? 0) < base) return "conflict";
  const [, , at, writingSince] = file.lastSave?.split(":") ?? [];
  if (!saveId || !isOwnVersion(file, saveId) || Number(at) > saveId.at) return "conflict";
  if (writingSince) return Date.now() - Number(writingSince) < WRITING_MS ? "writing" : "continues";
  return Number(at) === saveId.at ? "stored" : "continues";
}
