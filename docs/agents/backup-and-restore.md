# Backup and Restore

Read this before you change Backup, Restore, Auto Backup or Import Database. A Restore replaces all data of the installation, so it either finishes as a whole or changes nothing.

## Both databases

- `finishRestore` (`server/lib/restore-finish.ts`) does what follows the Restore: it runs `updateDatabase`, which the server also runs at its start, and puts the list of backups back. Put every new repair of old tables in `updateDatabase`, not in `server/run.ts`, so a backup of an older version can be used at once.
- The list of backups describes files on the disk, so keep it as it was before the Restore. The one inside a backup is older than its own file.
- Every file that changed gets a version that no browser has seen (`raiseFileVersions`), or an old draft can overwrite it. See [saving-and-loading.md](./saving-and-loading.md#a-save-whose-answer-got-lost).

## PostgreSQL

- Run `pg_dump` and `psql` only through `startPostgresTool` (`server/lib/postgres-tools.ts`): without a shell, with the password in `PGPASSWORD`. Show the user only a `BackupError`; any other message stays on the server.
- Restore is one `psql` transaction that empties `public` first and stops at the first error. `EMPTY_SCHEMA` drops the objects and keeps the schema, because the role of the app often does not own it. Objects in other schemas stay, so refuse a backup that also holds another schema as a whole.
- psql takes the end of a file for the end of the rows. `writeRestoreScript` therefore refuses a file without the last line of `pg_dump`. It also leaves out the lines that only the owner of the schema may run, and settings that an older server does not know.
- A line about an owner or a right may fail without the rest (`ifRoleAllows`), because the role of a backup can be gone or be another one than the app has now.
- Change lines only between statements, never inside a text or a function body (`openQuote`).
- The log names the row that PostgreSQL refused, never its text (`readReason`).
- Tables that are new since the version of the backup come with the next restart (`prisma db push` in the Docker entrypoint).
- `server/lib/local-backup.integration.test.ts` needs a real server and `pg_dump`; it is part of `npm run test:db-client:integration`. Run it also on a server older than 17 after a change to the Restore.

## SQLite

- Restore and Import Database replace the content of the database that is open, never the file. `erdbpro mcp` keeps the old file open, and in WAL mode the changes in its `-wal` file would become part of the new one. `restoreSqlite` (`server/lib/sqlite-backup.ts`) copies all pages in one transaction, so a Restore that fails or is killed changes nothing, and a program that is already open reads the new content at once.
- `backup()` of better-sqlite3 also reports success when a lock kept it from copying. `restoreSqlite` therefore looks for its mark (`user_version`) in the database and tries again for 30 seconds.
- SQLite does not copy pages of another size into a WAL database, so `unpackSqliteBackup` gives the copy the page size of the database first.
- Desktop and CLI also add the backups that only an imported database knows, when the file is still there and has a name the app gave it, because Auto Backup deletes the files of old entries.
- `server/lib/sqlite-restore.test.ts` runs the real server code while another process has the database open; it is part of `npm run test:sqlite`.
