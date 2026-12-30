import { mkdir, access } from "fs/promises";
import path from "path";
import os from "os";
import { randomUUID } from "crypto";
import { logger } from "./logger.js";
import { isDesktopMode, isLocalPostgres } from "./config.js";
import { prisma } from "./prisma.js";
import { BackupError } from "./backup-error.js";
import { dumpPostgres, restorePostgres, writeRestoreScript } from "./postgres-backup.js";
import { finishRestore } from "./restore-finish.js";
import { readFileVersions } from "./restore-versions.js";
import { dumpSqlite, removeSqliteFile, restoreSqlite, unpackSqliteBackup } from "./sqlite-backup.js";

/**
 * App-specific folder name (display name) appended to user's home directory
 * when no custom backup folder is set.
 */
const APP_FOLDER_NAME = "ERD Builder Pro";

/**
 * Cross-platform default backup directory.
 * - macOS / Linux: `~/ERD Builder Pro`
 * - Windows: `~\Documents\ERD Builder Pro` (Windows convention)
 */
export function getDefaultBackupDir(): string {
  const home = os.homedir();
  if (process.platform === "win32") {
    return path.join(home, "Documents", APP_FOLDER_NAME);
  }
  return path.join(home, APP_FOLDER_NAME);
}

/**
 * Resolve the effective backup directory for a user.
 * - If user has a custom `backupFolder` in `UserPreference`, return that (resolved to absolute).
 * - Otherwise, return the OS-aware default (`~/ERD Builder Pro`).
 * - Null DB → default (no preference row yet).
 */
export async function getBackupDirForUser(userId: string): Promise<string> {
  try {
    const pref = await prisma?.userPreference.findUnique({
      where: { userId },
      select: { backupFolder: true },
    });
    const custom = pref?.backupFolder?.trim();
    if (custom) {
      // Resolve relative paths against the user's home directory.
      if (path.isAbsolute(custom)) return custom;
      return path.resolve(os.homedir(), custom);
    }
  } catch (err) {
    logger.error({ err, userId }, "Failed to read user backup preference");
  }
  return getDefaultBackupDir();
}

/**
 * Ensure the backup directory exists (creates it recursively if missing).
 */
export async function ensureBackupDir(dir: string): Promise<void> {
  try {
    await access(dir);
  } catch {
    await mkdir(dir, { recursive: true });
    logger.info({ path: dir }, "Created backup directory");
  }
}

/**
 * Create a database backup (SQLite or PostgreSQL)
 * Returns the absolute filesystem path of the gzipped backup file and its size.
 * The absolute path is stored in DB so the file is locatable even if the
 * user later changes their backup folder setting.
 */
export async function createLocalBackup(
  backupId: string,
  userId: string
): Promise<{ filePath: string; fileSize: number; fullPath: string }> {
  const backupDir = await getBackupDirForUser(userId);
  await ensureBackupDir(backupDir);

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const filename = `backup_${backupId}_${timestamp}.sql.gz`;
  const outputPath = path.join(backupDir, filename);

  if (isDesktopMode()) {
    // SQLite backup
    return await backupSQLite(outputPath);
  } else if (isLocalPostgres()) {
    // PostgreSQL backup
    return await backupPostgreSQL(outputPath);
  } else {
    throw new Error("Local backup not supported for Supabase mode");
  }
}

/**
 * Backup SQLite database using better-sqlite3 (no CLI required)
 */
async function backupSQLite(
  outputPath: string
): Promise<{ filePath: string; fileSize: number; fullPath: string }> {
  logger.info({ outputPath }, "Starting SQLite backup");
  try {
    const size = await dumpSqlite(outputPath);
    logger.info({ outputPath, size }, "SQLite backup completed");
    return { filePath: outputPath, fileSize: size, fullPath: outputPath };
  } catch (error: any) {
    logger.error({ err: error }, "SQLite backup failed");
    throw new Error(`SQLite backup failed: ${error.message}`);
  }
}

/**
 * Backup PostgreSQL database
 */
async function backupPostgreSQL(
  outputPath: string
): Promise<{ filePath: string; fileSize: number; fullPath: string }> {
  logger.info({ outputPath }, "Starting PostgreSQL backup");
  try {
    const size = await dumpPostgres(outputPath);
    logger.info({ outputPath, size }, "PostgreSQL backup completed");
    return { filePath: outputPath, fileSize: size, fullPath: outputPath };
  } catch (error) {
    logger.error({ err: error }, "PostgreSQL backup failed");
    throw new BackupError(`PostgreSQL backup failed: ${messageForUser(error)}`);
  }
}

/** On SQLite every message is shown, as before. On PostgreSQL only the ones written for the user are. */
function messageForUser(error: any): string {
  return isDesktopMode() || error instanceof BackupError ? error.message : "The server log has the reason.";
}

/** On PostgreSQL everything up to a failure is undone, and the message has to say so. */
const restoreFailed = () => isDesktopMode() ? "" : "Restore failed. Nothing was changed. ";

/**
 * Get the filesystem path for a backup file.
 * Since `filePath` is now stored as an absolute path, this is a passthrough
 * (kept async for API stability with existing call sites).
 */
export async function getBackupFilePath(
  absolutePath: string,
  _userId: string
): Promise<string> {
  return absolutePath;
}

/**
 * Progress event emitted during `restoreLocalBackup`.
 * Phases (in order):
 *   - "pre-restore" : creating the safety backup of current state (0–25%)
 *   - "decompress"  : gunzip the backup file (25–40%)
 *   - "replace"     : overwrite the live DB (40–95%)
 *   - "cleanup"     : remove temp .decompressed file (95–100%)
 */
export type RestoreProgressPhase =
  | "pre-restore"
  | "decompress"
  | "replace"
  | "cleanup";

export interface RestoreProgressEvent {
  phase: RestoreProgressPhase;
  percent: number;        // 0–100
  message: string;
}

/**
 * Restore the database from a gzipped backup file.
 *
 * SAFETY: Before restoring, an automatic pre-restore backup of the current
 * state is created and stored in the same backup directory. If anything
 * goes wrong, the user can roll back by restoring that pre-restore backup.
 *
 * Returns the ID + name of the auto-created pre-restore record so the
 * client can surface it in the UI.
 *
 * If `onProgress` is provided, it is called at each phase milestone with a
 * `RestoreProgressEvent`.
 *
 * WARNING: This is destructive. The current database is replaced with
 * the backup contents. The user's session might be invalidated if the
 * restored user table no longer contains the current user — in that
 * case they'll need to log in again.
 *
 * Only supported in local mode (desktop SQLite / local PostgreSQL).
 */
export async function restoreLocalBackup(
  backupAbsolutePath: string,
  userId: string,
  onProgress?: (event: RestoreProgressEvent) => void,
  originalBackupId?: string
): Promise<{ autoBackupId: string; autoBackupName: string }> {
  // 1. Verify the backup file exists on disk
  try {
    await access(backupAbsolutePath);
  } catch {
    throw new BackupError("Backup file not found on disk");
  }

  if (!isDesktopMode() && !isLocalPostgres()) {
    throw new BackupError("Restore is only supported in local mode (desktop / local PostgreSQL)");
  }

  // 2. Create a pre-restore safety backup of the current state.
  //    If this fails, abort the restore — better to keep current data
  //    than to risk losing it with no rollback path.
  //
  //    We manage the DB record ourselves (instead of going through the
  //    /api/backups route) so we can synchronously wait for the backup
  //    to complete and verify success before proceeding with the restore.
  const autoBackupId = randomUUID();
  const autoBackupName = `PreRestore_${new Date()
    .toISOString()
    .slice(0, 19)
    .replace(/[T:]/g, "-")}`;

  onProgress?.({
    phase: "pre-restore",
    percent: 5,
    message: "Creating safety backup of current database...",
  });

  let autoBackupRecord = await prisma?.backup.create({
    data: {
      id: autoBackupId,
      userId,
      name: autoBackupName,
      status: "pending",
    },
  });

  try {
    const autoBackupResult = await createLocalBackup(autoBackupId, userId);
    autoBackupRecord = await prisma?.backup.update({
      where: { id: autoBackupId },
      data: {
        filePath: autoBackupResult.filePath,
        fileSize: autoBackupResult.fileSize,
        status: "completed",
        destinations: "local",
      },
    });
  } catch (err: any) {
    logger.error({ err, userId, autoBackupId }, "Pre-restore safety backup failed");
    if (prisma) {
      await prisma.backup.update({
        where: { id: autoBackupId },
        data: { status: "failed" },
      }).catch(() => {});
    }
    throw new BackupError(`${restoreFailed()}Failed to create pre-restore safety backup: ${messageForUser(err)}`);
  }

  if (!autoBackupRecord || autoBackupRecord.status !== "completed") {
    throw new BackupError("Pre-restore safety backup did not complete. Aborting restore.");
  }
  logger.info(
    { autoBackupId, autoBackupName, filePath: autoBackupRecord.filePath },
    "Pre-restore safety backup created"
  );
  onProgress?.({
    phase: "pre-restore",
    percent: 25,
    message: "Safety backup complete",
  });

  // 3. Decompress the backup to a temp file next to the original.
  //    Using `.decompressed` suffix (not `.db`) so it can't be mistaken
  //    for a valid backup if the restore is interrupted.
  const tempDbPath = `${backupAbsolutePath}.decompressed`;

  // Wrap the full destructive path (decompress + replace) in one try/catch
  // so any failure — corrupt gzip, bad SQL, locked DB file — is attributed
  // to the pre-restore safety backup, which the user can roll back to.
  try {
    onProgress?.({
      phase: "decompress",
      percent: 30,
      message: "Decompressing backup file...",
    });
    if (isDesktopMode()) {
      await unpackSqliteBackup(backupAbsolutePath, tempDbPath);
    } else {
      await writeRestoreScript(backupAbsolutePath, tempDbPath);
    }
    onProgress?.({
      phase: "decompress",
      percent: 40,
      message: "Decompression complete",
    });

    const backupList = (await prisma?.backup.findMany()) ?? [];
    const filesBefore = await readFileVersions();

    // 4. Replace the content of the live database. Both ways are one
    //    transaction: after an error the database is as it was before.
    logger.info({ tempDbPath }, "Replacing the content of the database");
    onProgress?.({
      phase: "replace",
      percent: 45,
      message: "Replacing database (this may take a while)...",
    });
    if (isDesktopMode()) {
      // Prisma keeps its connection, like every other program that has
      // the database open: SQLite shows them all the new content.
      await restoreSqlite(tempDbPath);
    } else {
      // The tables are dropped, so no connection of the app may hold one.
      // Prisma reconnects on the next query.
      await prisma?.$disconnect();
      await restorePostgres(tempDbPath);
    }
    // The content is back and stays, so a failure from here on is no failed Restore.
    await finishRestore(backupList, filesBefore).catch((err) => {
      logger.error({ err }, "Restored database could not be updated — restart the server");
    });
    onProgress?.({
      phase: "replace",
      percent: 95,
      message: "Database replaced",
    });
  } catch (destructiveErr: any) {
    // The pre-restore safety backup is already on disk + DB at this point.
    // Surface its identity to the caller so the client can tell the user
    // "your current data is safe in pre-restore backup X" — even though
    // the destructive replace failed, the user can still roll back to it.
    logger.error(
      { err: destructiveErr, autoBackupId, autoBackupName },
      "Destructive restore step failed (pre-restore safety backup is intact)"
    );
    const wrapped = new BackupError(
      `${restoreFailed()}${messageForUser(destructiveErr).replace(/\.$/, "")}. ` +
      `Your current data is preserved in pre-restore backup "${autoBackupName}".`
    );
    wrapped.autoBackupId = autoBackupId;
    wrapped.autoBackupName = autoBackupName;
    throw wrapped;
  } finally {
    // 5. Cleanup the decompressed temp file (best-effort)
    try {
      await removeSqliteFile(tempDbPath);
    } catch (err) {
      logger.warn({ err, tempDbPath }, "Failed to cleanup temp restore file");
    }
    // Re-establish the Prisma connection that was closed for PostgreSQL.
    // It would reconnect on the next query, but calling $connect() here
    // surfaces errors early (rather than on the user's first query).
    try {
      await prisma?.$connect();
      logger.info("Prisma reconnected after restore");

      // finishRestore() keeps the list of backups. If it failed, the record
      // of this backup is the one from inside the backup, which says "pending".
      if (originalBackupId) {
        try {
          await prisma?.backup.update({
            where: { id: originalBackupId },
            data: { status: "completed" },
          });
        } catch (statusErr) {
          // The backup record may not exist in the restored database
          // (e.g. it was created after the backup snapshot was taken).
          logger.warn(
            { err: statusErr, id: originalBackupId },
            "Could not restore backup status after DB replacement"
          );
        }
      }
    } catch (reconnectErr) {
      logger.error(
        { err: reconnectErr },
        "Failed to reconnect Prisma after restore — server may need restart"
      );
    }
    onProgress?.({
      phase: "cleanup",
      percent: 99,
      message: "Cleaning up...",
    });
  }

  onProgress?.({
    phase: "cleanup",
    percent: 100,
    message: "Restore complete",
  });
  logger.info(
    { backupAbsolutePath, autoBackupId, autoBackupName },
    "Database restore completed"
  );

  return { autoBackupId, autoBackupName };
}
