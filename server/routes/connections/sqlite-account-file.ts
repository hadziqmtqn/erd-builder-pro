import { existsSync } from "node:fs";

interface SavedAccount {
  host?: string | null;
  catalogs: { id: number; databaseName: string }[];
}

/**
 * The databases of an edited account that have to move to its new file. A SQLite account names its file twice: in the
 * account, and in the database under it, which is the one that DB Clients, imports and Test open (BUG-224).
 *
 * The app gives a SQLite account one database, so that one gets the file of the account. When the file was not changed,
 * it moves only to a file that exists. That repairs an account whose file was changed before the fix, and leaves an
 * account from version 2.2 alone: its host is "localhost" while its database has the real file. Of several databases
 * only the one with the old file moves.
 */
export function catalogsToMove(account: SavedAccount, type: string, file: string): number[] {
  if (type !== "sqlite" || !file) return [];
  const oldFile = account.host?.trim();
  if (file === oldFile && !existsSync(file)) return [];
  return account.catalogs
    .filter(({ databaseName }) => databaseName !== file && (account.catalogs.length === 1 || databaseName === oldFile))
    .map(catalog => catalog.id);
}
