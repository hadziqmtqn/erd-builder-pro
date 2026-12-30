import { compareWithLastSave, type SaveId } from "./last-save.js";

/** Row filter that only matches while the stored version still equals the client's base version (null counts as 0). */
export function versionedWhere(id: number | bigint, expectedVersion: number | null | undefined): Record<string, unknown> {
  if (expectedVersion === undefined || expectedVersion === null) return { id };
  return expectedVersion === 0
    ? { id, OR: [{ version: 0 }, { version: null }] }
    : { id, version: expectedVersion };
}

/** Accepts only a non-negative integer version from a request body; anything else means "not sent". */
export function parseExpectedVersion(value: unknown): number | undefined {
  const parsed = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof parsed === "number" && Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

/**
 * Writes on top of `expectedVersion`. When the file has moved on, but only by an earlier save of the same series, the
 * write goes on top of that save, or is not needed because it is that save (BUG-208).
 */
export async function writeOnVersion(
  expectedVersion: number | undefined,
  saveId: SaveId | undefined,
  write: (base: number | undefined) => Promise<{ count: number }>,
  readLatest: () => Promise<{ version: number | null; lastSave?: string | null } | null>,
): Promise<{ outcome: "written"; base: number | undefined } | { outcome: "stored" | "writing" | "conflict"; currentVersion: number | null }> {
  let base = expectedVersion;
  for (;;) {
    if ((await write(base)).count === 1) return { outcome: "written", base };
    const latest = await readLatest();
    const found = latest ? compareWithLastSave(latest, saveId, base) : "conflict";
    if (found !== "continues") return { outcome: found, currentVersion: latest?.version ?? null };
    // The same base again: something other than the version keeps this row from being written.
    if (latest!.version === base) return { outcome: "conflict", currentVersion: base ?? null };
    base = latest!.version ?? undefined;
  }
}
