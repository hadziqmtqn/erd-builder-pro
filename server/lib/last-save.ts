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

/** The Supabase schema has no `last_save` column. */
const keepsLastSave = () => isDesktopMode() || isLocalPostgres();

/**
 * The column to write together with `version`. It repeats that version, so a write that does not know the column makes it
 * out of date. An ERD is saved in several steps: until the last one, `writingSince` says when the first one ran.
 */
export function lastSave(version: number, saveId: SaveId | undefined, writingSince?: number): { lastSave?: string | null } {
  if (!keepsLastSave()) return {};
  return { lastSave: saveId ? [version, saveId.series, saveId.at, writingSince ?? ""].join(":") : null };
}

export const versionAndLastSave = () => ({ version: true, ...(keepsLastSave() && { lastSave: true }) });

/** After this long, the server that ran an unfinished ERD save must have stopped. */
const WRITING_MS = 60_000;

/**
 * What a save that is based on an older version finds in the file:
 * - `stored`: this very save. Only its answer was lost.
 * - `continues`: an earlier save of its own series, so it belongs on top of that one.
 * - `writing`: a save of its own series that is still being written. It has to be sent again later.
 * - `conflict`: anything else, a newer save of its own series included. Writing would overwrite what is there.
 */
export function compareWithLastSave(file: { version: number | null; lastSave?: string | null }, saveId: SaveId | undefined): "stored" | "continues" | "writing" | "conflict" {
  const [version, series, at, writingSince] = file.lastSave?.split(":") ?? [];
  if (!saveId || series !== saveId.series || Number(version) !== file.version || Number(at) > saveId.at) return "conflict";
  if (writingSince) return Date.now() - Number(writingSince) < WRITING_MS ? "writing" : "continues";
  return Number(at) === saveId.at ? "stored" : "continues";
}
