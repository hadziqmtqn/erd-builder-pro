# DBML, Import SQL, SQL export and Laravel migrations

Read this before you change code that turns an ERD into text or text into an ERD. Deleted columns and linked types follow the rules in [erd-canvas.md](./erd-canvas.md).

## DBML text belongs to the user

- After a canvas change, write saved DBML only through `syncDBMLWithCanvas(text, nodes, edges)` (`src/lib/dbml-canvas-sync.ts`), never with plain `erdToDBML()`. It writes only the changed lines again, keeps comments and blocks the canvas does not hold (`TableGroup`, `Project`), and gives the earlier text back after Undo. It never throws, so its text cannot stop a save: what it cannot update is generated from the canvas.
- The next canvas save starts from the text in `useDiagrams` (`dbmlSourceRef`), because the list of files can hold an older one. Whatever replaces the canvas also replaces that text: `useERDSession` gives the loaded content to `showDbmlSource`, with the text of the draft when it shows a draft that is not uploaded yet. Text that is still being typed in the drawer stays.
- Keep an index with an expression, such as ``(email, `lower(status)`)``, in the text only, never on the canvas or in an export. An index there has only columns and would be a stricter rule on the ones that are left. `carryExpressionIndexes` (`src/lib/dbml-expression-indexes.ts`) keeps the line when its table is written again. Older versions saved the index on the columns that were left, so pass a stored canvas through `withoutNarrowedIndexes` wherever you read one.
- The linter and the converter must read the same text. Repeat in `DBMLEditorLinter` every step that `dbmlToERD` uses to prepare text for the parser, and empty lines instead of removing them, or errors point at the wrong line. For `Checks`, `src/lib/dbml-checks.ts` finds the blocks once for both: `blankDBMLChecks` empties only what `readDBMLChecks` reads.

## Import SQL into an ERD

- The path is `sql-lexer.ts` (tokens) → `sql-clauses.ts` (columns, constraints, indexes) → `sqlParser.ts` (`parseSqlDdl`, `parseSQLToERD`) → `sql-metadata.ts` (checks, indexes, comments and relations in the shapes `dbmlToERD` writes), all in `src/lib/`. The server and MCP use the same parser, so these files import each other by relative paths ending in `.js`.
- Never cut comments or split statements with a regex before `tokenizeSql`: `#`, `--` and `;` inside quotes are text, and a full dump has rows with any text in them.
- PostgreSQL and MySQL read `\'` differently. `isPostgres` looks for a mark outside comments and texts, then for the reading that closes every text. Never search the raw SQL for one.
- A unique constraint or index on one column ticks `is_unique`. It stays as an index too only when somebody chose its name (`isAutomaticUniqueName`); the SQL export then writes that index instead of `UNIQUE` on the column.
- In the review step (`mergeSQLTables`) the SQL wins for every column it lists. Checks, indexes and comments are added, or replaced by name, and nothing is deleted except the key or unique entry of a column that lost that mark.
- A difference is whatever makes the review texts differ, so add a new column property to `describeColumn` as well. Without a difference `importSQLTables` adds only the new tables, or a copy of every table when none is new.
- Not imported: expression, FULLTEXT and SPATIAL indexes, index conditions and prefix lengths, the name of a composite foreign key, the precision of a time, and the time zone of `timestamp with time zone` (only the PostgreSQL export knows `TIMESTAMPTZ`; the others would write it as is or as a string).

## SQL export

- The SQL export has to be able to create whatever the import keeps. The import therefore leaves out sequence defaults, array defaults and casts to types of the schema (`src/lib/sql-casts.ts`).
- The export (`src/lib/sql-table-metadata.ts`) gives MySQL a key prefix on TEXT and long VARCHAR columns, a default in parentheses on TEXT and doubled backslashes in a comment. It writes no default on an automatic primary key, and puts the table in front of a name the target database allows only once.
- Otherwise `DEFAULT` and `CHECK` text stays as written; nothing translates it between PostgreSQL and MySQL. Rewrite only the quoted column names in a `CHECK`, always with `replaceQuotedNames`: a regex also changes the same name inside a text.

## Laravel migrations

- `laravelMigrationsToDBML` never runs the PHP. `laravel-php.ts` reads calls, closures and plain values from its text, `laravel-blueprint.ts` and `laravel-columns.ts` apply each `$table` call to the table model in `laravel-tables.ts`, and `laravel-dbml.ts` writes the DBML.
- A call that drops or renames something must also change the indexes and foreign keys.
- The migration's own methods are written out where `up()` calls them. Of an `if … else` or `match` only the last branch that changes the tables is read.
- One index or foreign key on an unknown column or table, or between types that `canRelateTypes` refuses, makes the whole schema unreadable. `leaveOutUnknown` leaves those out with a warning.
- Any warning fails `erdbpro schema check --fail-on-warnings`, so warn only when the result may differ from what the migrations do.
