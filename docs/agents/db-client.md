# DB Client

Read this before you change a database connector, the structure panel, the data viewer, or an export of rows. The DB Client works on the user's own databases, so a mistake here damages data we cannot restore. Import SQL has its own file: [db-client-import.md](./db-client-import.md).

CI has no PostgreSQL or MySQL server. After a change to a connector, a structure statement or the reading of values, run `npm run test:db-client:integration`; `docker-compose.integration.yml` has both servers.

## Values

- Read rows only through `readRows` (`server/lib/db-connectors/exact-rows.ts`). It takes every value as the database writes it, before the driver makes a Date, a Buffer or a rounded number of it. A value that is more than text, a number or a boolean travels as a small object (`DbCell` in `src/lib/db-cell.ts`: `hex`, `number`, `json`, `array`).
- Show and edit such a value with `cellText`, write it in a JSON export with `cellJson`, and write SQL and CSV only with `src/lib/db-row-export.ts`. Never use `String(value)`, `JSON.stringify(row)` or `new Date()` on a row. The server turns the objects of a key or a changed row back with `rowParameters`.
- A MySQL `TIMESTAMP` depends on the time zone of the session: a SQL export reads it in UTC, and its file sets the same time zone around the INSERT lines (`insertFrame`).
- The MCP tool `db_query_read_only` reads through `readRows` too and writes its rows with `jsonRow`. `runReadOnlyQuery` returns JSON text: never parse and stringify it again, or the numbers inside a JSON column are rounded.

## Indexes

- An index can be more than its columns: an expression, `WHERE`, `INCLUDE`, an order, a prefix length and so on. The connectors compare what the database says about it with an index on only its columns (`server/lib/db-connectors/index-definition.ts`). When the two differ, the index gets a `definition`, the statement that creates it, and its `column_name` holds every part instead of a list of columns.
- Never write an index with a `definition` from its columns: that is another rule, often a stricter one. The structure panel only renames or deletes it, and the table SQL prints the `definition`. A new name alone never drops and adds an index again (`structure-index.ts`).
- MySQL takes a deleted column out of a composite UNIQUE index and keeps the rest. So Delete Column drops that index in the same statement, and the dialog names it (`shared/db-client-indexes.ts`).

## Keys

- A PostgreSQL constraint name is unique per table only. Read keys from `pg_constraint` by table id, never by name from `information_schema`, and look them up per table: a CTE with the keys of every table is read again for each table.
- The column form sends the foreign key of its column with every save. `foreignKeyStatements` (`structure-foreign-key.ts`) leaves one that did not change alone, refuses to change one over several columns, and keeps a replaced one `DEFERRABLE`.
- A MySQL foreign key to another database has `ref_schema`, and its `ref_table` is `database.table`. The schema holds only the open database, so follow a key (ERD line, parent rows) only when `foreignKeysWithinDatabase()` gives it. Never look its table up by the bare name: saving would move the key.

## The file of a SQLite account

- A SQLite account names its file twice: as the `host` of the account and as the `databaseName` of its catalog. DB Clients, imports and Test open the one in the catalog, so `updateAccount` moves it with the account (`catalogsToMove` in `server/routes/connections/sqlite-account-file.ts`) and answers with `movedCatalogIds`.
- In an account from an old version the `host` is `localhost` and only the catalog has the file. So when the path was not changed, the catalog moves only to a file that exists, or a new name for the account would break it.
- The browser keeps the schema and rows of a database until Refresh, so `forgetDatabases` drops them after a move. Otherwise the DB Client shows rows of the old file, and an edit of one is written to the new file.
