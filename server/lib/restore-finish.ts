import type { Backup } from "@prisma/client";
import { access } from "node:fs/promises";
import path from "node:path";
import { isDesktopInstall, isDesktopMode } from "./config.js";
import { updateDatabase } from "./database-update.js";
import { findOrCreateDesktopUser } from "./desktop-auth.js";
import { logger } from "./logger.js";
import { prisma } from "./prisma.js";
import { raiseFileVersions, type FileVersions } from "./restore-versions.js";
import { backfillUids } from "./startup-migration.js";

/** A backup of an older version brings its older tables back, so they get the same update as at the start of the server. */
export async function finishRestore(backups: Backup[], filesBefore: FileVersions): Promise<void> {
  try {
    await updateDatabase();
    await backfillUids();
    await raiseFileVersions(filesBefore);
  } finally {
    await keepBackupList(backups);
  }
}

/**
 * The list of backups describes files on the disk and not the content of the database: it stays as it was before the
 * Restore. The list inside a backup is older than its own file, so the safety backup would be missing from it and the
 * restored backup would still be unfinished.
 */
async function keepBackupList(backups: Backup[]): Promise<void> {
  if (!prisma) return;
  const users = new Set((await prisma.user.findMany({ select: { id: true } })).map((user) => user.id));
  const isKnown = (backup: Backup) => !backup.userId || users.has(backup.userId);
  // Desktop and CLI have one user, whose id is another one in a database from another installation.
  const desktopUser = isDesktopInstall() && !backups.every(isKnown) ? (await findOrCreateDesktopUser()).id : null;
  const kept = backups.flatMap((backup) => isKnown(backup) ? [backup] : desktopUser ? [{ ...backup, userId: desktopUser }] : []);
  const found = isDesktopMode() ? await onlyInRestoredList(backups) : [];
  await prisma.$transaction([prisma.backup.deleteMany(), prisma.backup.createMany({ data: [...kept, ...found] })]);
  if (kept.length < backups.length) {
    logger.warn({ count: backups.length - kept.length }, "Backups of users that are not in the restored database left the list; their files are still on the disk");
  }
}

/** After a new installation only the imported database knows the earlier backups. Those whose file is here stay in the list. */
async function onlyInRestoredList(backups: Backup[]): Promise<Backup[]> {
  const listed = new Set(backups.flatMap((backup) => [backup.id, backup.filePath]));
  const found: Backup[] = [];
  for (const backup of await prisma!.backup.findMany({ where: { status: "completed" } })) {
    if (!backup.filePath || listed.has(backup.id) || listed.has(backup.filePath)) continue;
    // Auto Backup deletes the files of old entries, so only a file that the app itself made may come in.
    if (!/^backup_[\w-]+\.sql\.gz$/.test(path.basename(backup.filePath))) continue;
    if (await access(backup.filePath).then(() => true, () => false)) found.push(backup);
  }
  return found;
}
