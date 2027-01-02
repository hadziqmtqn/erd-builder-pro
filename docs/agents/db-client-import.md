# DB Client: Import SQL

Read this before you change how an SQL file is read or run against a user's database. General rules are in [db-client.md](./db-client.md). Run `npm run test:db-client:integration` after a change.

## Reading the file

- The dialog sends the bytes of the file (`fileToBase64`), never `file.text()`, which replaces every byte that is not UTF-8. `readImportFile` turns them into statements or throws before anything is run. A UTF-8 file is sent as text. PostgreSQL and SQLite take only UTF-8.
- `readSql` (`server/routes/connections/sql-reader.ts`) splits a file by the rules of the database that runs it. Look for words in its `code`, where values, names and comments are hidden, and never split or search the raw text.
- MySQL refuses a plain default on a JSON, TEXT, BLOB or spatial column (`text DEFAULT 'abc'`), so `normalizeMySqlCreateTableDefaults` leaves it out. A default in parentheses is an expression that MySQL accepts: it always stays. `hideNested` hides what is inside the parentheses of a column, so a comma, a parenthesis or the word DEFAULT in there is never taken for that of the column.

## MySQL character sets

- `mysqldump` writes binary values as they are, and the character set changes inside a dump: `CREATE TABLE` is always UTF-8. For such a file, a statement is a string with one character per byte and a `charset`, sent through `connectMysqlBytes`.
- `mysql-import-charset.ts` follows `SET NAMES` and `character_set_client` and accepts `utf8mb4`, `binary` and `latin1`. Do not add a character set such as `gbk` or `sjis`: a backslash can be the second byte of a character there, so MySQL would read the file in another way than `readSql`.
- Refuse a file that is UTF-8 as a whole but names `latin1`. It is a dump of text that only looks like UTF-8, or was saved again as UTF-8, and nothing tells which.
- A literal that is not UTF-8 needs `_binary` in front of it or a binary column. MariaDB writes no `_binary`, so the column comes from the `CREATE TABLE` in the file; without one, the file is refused. In SQL mode without STRICT, MySQL would store `?` for such text and only give a warning.

## MySQL session settings

- A file may change only the session settings that `mysql-settings.ts` lists. The import runs `sql_mode`, `time_zone`, `foreign_key_checks` and user variables, because the rows depend on them. It accepts the others and leaves them out: it sets the character set of each statement itself and commits every statement on its own.
- `/*!40101 SET … */` counts as a statement, and the reading follows the `sql_mode` that the file sets.
- End the session of a MySQL or PostgreSQL import afterwards, also after an error, so nothing that the file changed in it reaches the connection pool.

## When an import fails

- PostgreSQL runs the file in one transaction, and SQLite changes a copy that replaces the file at the end, so a failed import changes nothing.
- MySQL commits every statement. After an error the import drops only the tables that the file created; rows it added to a table that was already there stay. Check the whole file before the first statement runs.

## PostgreSQL

- `postgresSql` (`postgresql-dump.ts`) is the only list of what a file may have besides its tables. It accepts a `SET` or `SELECT` only in the exact form that `pg_dump` writes. A setting of the file runs as `SET LOCAL`, so it ends with the transaction.
- `ROLLBACK` does not undo `setval`, so `runPostgresImport` restarts the sequence first, in the same transaction. Then a failed import leaves the old value (PostgreSQL 10 and newer).
- The rows after `COPY … FROM stdin` are not SQL. Refuse such a file before any other check, and name the `pg_dump` options to use.
