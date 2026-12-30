import Database from "better-sqlite3";
import { randomInt } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { access, rm, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { createGunzip, createGzip } from "node:zlib";
import { BackupError } from "./backup-error.js";
import { assertApplicationDatabase } from "./sqlite-import.js";

/** The file in DATABASE_URL, such as "file:./data.db". */
export function sqliteDatabasePath(): string {
  const file = (process.env.DATABASE_URL || "").replace(/^file:/, "").trim();
  if (!file.endsWith(".db")) throw new BackupError("Invalid SQLite DATABASE_URL format");
  return path.resolve(process.cwd(), file);
}

/** Writes the whole database to a gzipped SQLite file and returns its size. */
export async function dumpSqlite(outputPath: string): Promise<number> {
  const dbPath = sqliteDatabasePath();
  await access(dbPath);

  const tempPath = outputPath.replace(".gz", "");
  const db = new Database(dbPath, { readonly: true });
  try {
    await db.backup(tempPath);
  } finally {
    db.close();
  }
  await pipeline(createReadStream(tempPath), createGzip(), createWriteStream(outputPath));
  await unlink(tempPath);
  return (await stat(outputPath)).size;
}

/** Removes a SQLite file and the ones that SQLite keeps beside it. */
export async function removeSqliteFile(file: string): Promise<void> {
  for (const suffix of ["", "-wal", "-shm", "-journal"]) await rm(file + suffix, { force: true });
}

const pageSize = (db: Database.Database) => db.pragma("page_size", { simple: true }) as number;

/** Unpacks a backup into the file that `restoreSqlite` copies. Nothing has touched the database when this fails. */
export async function unpackSqliteBackup(backupPath: string, copyPath: string): Promise<void> {
  // SQLite would read a -wal file that an earlier Restore left here as part of the new copy.
  await removeSqliteFile(copyPath);
  await pipeline(createReadStream(backupPath), createGunzip(), createWriteStream(copyPath));

  const live = new Database(sqliteDatabasePath(), { readonly: true });
  const copy = new Database(copyPath);
  try {
    // A backup of a database in WAL mode is in that mode too, and reading it would leave files beside it.
    copy.pragma("journal_mode = DELETE");
    assertApplicationDatabase(copy);
    // SQLite refuses to copy pages of another size into a database in WAL mode.
    if (pageSize(copy) !== pageSize(live)) {
      copy.pragma(`page_size = ${pageSize(live)}`);
      copy.exec("VACUUM");
    }
  } finally {
    copy.close();
    live.close();
  }
}

/** Another program that keeps the database locked for this long stops the Restore instead of letting it wait forever. */
const LOCK_WAIT_MS = 30_000;
const ALL_PAGES = 0x7fffffff;

/**
 * Replaces the content of the database that is in use, in one transaction: after any error, or when the server is
 * killed, it is as it was before (BUG-213). Never replace the file itself. Another program such as `erdbpro mcp` keeps
 * the old file open, and in WAL mode the changes in the old -wal file would then be read as part of the new one.
 *
 * All pages are copied in one step, so no request of this server runs in between and waits for the lock.
 */
export async function restoreSqlite(copyPath: string, lockWaitMs = LOCK_WAIT_MS): Promise<void> {
  const dbPath = sqliteDatabasePath();
  const giveUpAt = Date.now() + lockWaitMs;
  const checkTime = () => {
    if (Date.now() >= giveUpAt) throw new BackupError("Another program is using the database. Close it and try again.");
  };

  const copy = new Database(copyPath);
  try {
    // `backup` also reports success when a lock kept it from starting or from saving. The mark tells whether the content
    // has really arrived; the app does not use `user_version` for anything else.
    const mark = randomInt(1, 0x7fffffff);
    copy.pragma(`user_version = ${mark}`);
    for (;;) {
      await copy.backup(dbPath, { progress: () => { checkTime(); return ALL_PAGES; } });
      if (hasMark(dbPath, mark)) return;
      checkTime();
      await sleep(100);
    }
  } finally {
    copy.close();
  }
}

function hasMark(dbPath: string, mark: number): boolean {
  const db = new Database(dbPath, { readonly: true, timeout: 0 });
  try {
    return db.pragma("user_version", { simple: true }) === mark;
  } catch (error: any) {
    if (String(error?.code).startsWith("SQLITE_BUSY")) return false; // Unknown, and copying again changes nothing.
    throw error;
  } finally {
    db.close();
  }
}
