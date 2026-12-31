import { prisma } from "./prisma.js";

const db = () => prisma!;
/** The files that a browser saves based on a version. */
const FILES = {
  diagrams: () => db().diagram.findMany({ select }),
  notes: () => db().note.findMany({ select }),
  drawings: () => db().drawing.findMany({ select }),
  flowcharts: () => db().flowchart.findMany({ select }),
};
const select = { id: true, uid: true, version: true, updatedAt: true } as const;
type FileRow = Awaited<ReturnType<(typeof FILES)[keyof typeof FILES]>>[number];
const key = (table: string, file: FileRow) => `${table}:${file.uid ?? file.id}`;
const tables = Object.keys(FILES) as (keyof typeof FILES)[];

/** What every file was before the Restore, by table and `uid`. */
export type FileVersions = Map<string, FileRow>;

export async function readFileVersions(): Promise<FileVersions> {
  const versions: FileVersions = new Map();
  if (!prisma) return versions;
  for (const table of tables) for (const file of await FILES[table]()) versions.set(key(table, file), file);
  return versions;
}

/**
 * More saves than a browser can have seen without this database knowing: of a file that was deleted for good after the
 * backup, or while the Restore was running.
 */
const UNSEEN_SAVES = 100_000;
const ROWS_PER_UPDATE = 1000;

/**
 * Gives every file that the Restore changed a version that no browser has seen (BUG-213). Otherwise a draft from before
 * the Restore, which was refused, would be accepted once new saves reach the version it is based on, and replace them.
 * A file that is the same as before keeps its version, so a page that shows it goes on saving.
 */
export async function raiseFileVersions(before: FileVersions): Promise<void> {
  if (!prisma) return;
  for (const table of tables) {
    const raised = (await FILES[table]()).flatMap((file) => {
      const earlier = before.get(key(table, file));
      if (earlier && earlier.version === file.version && earlier.updatedAt?.getTime() === file.updatedAt?.getTime()) return [];
      return [`(${file.id}, ${Math.max(earlier?.version ?? 0, file.version ?? 0) + UNSEEN_SAVES})`];
    });
    for (let from = 0; from < raised.length; from += ROWS_PER_UPDATE) {
      // Not through the model, which would also set `updated_at`. PostgreSQL and SQLite both name these columns so.
      await prisma.$executeRawUnsafe(
        `UPDATE "${table}" SET "_version" = raised.column2 FROM (VALUES ${raised.slice(from, from + ROWS_PER_UPDATE).join(", ")}) AS raised WHERE "${table}"."id" = raised.column1`,
      );
    }
  }
}
