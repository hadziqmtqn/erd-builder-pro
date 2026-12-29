/** A failed backup or Restore, with a message written for the user. The message of any other error stays on the server. */
export class BackupError extends Error {
  autoBackupId?: string;
  autoBackupName?: string;
}
