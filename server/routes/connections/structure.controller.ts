import { Request as ExpressRequest, Response as ExpressResponse } from "express";
import { fetchSchemaForClient, getConnector, invalidateSchemaCache } from "../../lib/db-connectors/registry.js";
import { changeSqliteFile } from "../../lib/db-connectors/sqlite.js";
import { buildCatalogConnectionInfo } from "./middleware.js";
import { assertDestructiveAllowed, assertWritable } from "../../lib/db-connectors/security.js";
import * as catalogsService from "./catalogs.service.js";
import { quoteIdentifier, tableSqlFor } from "./record-helpers.js";
import { buildConstraintStatements, buildCreateTableSql, buildStructureStatements, removedEnumValues } from "./structure-helpers.js";
import { buildIndexStatements } from "./structure-index.js";
import { readSql } from "./sql-reader.js";
import type { DbType } from "../../lib/db-connectors/types.js";
import { logger } from "../../lib/logger.js";

export const MAX_SQL_IMPORT_BYTES = 25 * 1024 * 1024;
const MYSQL_LARGE_VALUE_COLUMN = /((?:`(?:``|[^`])+`|[a-z0-9_$]+)\s+)((?:tiny|medium|long)?(?:text|blob)|json|geometry|point|linestring|polygon|multipoint|multilinestring|multipolygon|geometrycollection)\b([^,)]*)/gim;
const MYSQL_DEFAULT_VALUE = /\s+default\s+(?:null|\([^)]*\)|'(?:\\.|''|[^'])*'|"(?:\\.|""|[^"])*"|[^\s,]+)/i;

// Words that only a file of another database has. The message is a help: that file would fail in any case.
const OTHER_DATABASE: Record<DbType, { signs: RegExp; message: string }> = {
  postgresql: {
    signs: /`|\bauto_increment\b|\bengine\s*=|\bunsigned\b|\bpragma\s/i,
    message: "SQL file looks like MySQL/SQLite, not PostgreSQL",
  },
  mysql: {
    signs: /\bserial\b|::|\bcreate\s+extension\b|\bpragma\s/i,
    message: "SQL file looks like PostgreSQL/SQLite, not MySQL",
  },
  sqlite: {
    signs: /\bengine\s*=|\bauto_increment\b|\bcreate\s+extension\b|\bserial\b|\bset\s+foreign_key_checks\b/i,
    message: "SQL file looks incompatible with SQLite",
  },
};
const SUPPORTED_STATEMENT = /^(create\s+(table|(?:(?:unique|fulltext|spatial)\s+)?index)|alter\s+table|drop\s+table|drop\s+index|truncate\s+table|insert\s+into|set\s+foreign_key_checks|pragma\s+foreign_keys|begin|commit|rollback)\b/i;
const MYSQL_DUMP_CONTROL = /^(set\s+(?:(?:@@(?:session\.)?(?:sql_log_bin|foreign_key_checks|unique_checks|sql_mode|time_zone|character_set_[a-z_]+|collation_[a-z_]+))|(?:@@global\.gtid_purged)|(?:@[_a-z][\w$]*))(?:\s|=)|set\s+(?:names|sql_mode|time_zone|foreign_key_checks|unique_checks|character_set_[a-z_]+|collation_[a-z_]+|autocommit|sql_notes)\b|lock\s+tables\b|unlock\s+tables\b)/i;
const POSTGRES_TABLE_COMMENT = /^comment\s+on\s+table\b/i;
// In /*!50000grant … */, the word follows the version of the comment.
const FORBIDDEN_WORDS = /(?:\b|!\d+)(create\s+function|create\s+procedure|grant|revoke|copy\s+|attach\s+database|load_file|into\s+outfile)\b/i;
// The same words, for code without values and names: a statement is forbidden where it starts, a function or clause anywhere.
const FORBIDDEN_CODE = /(?:^|;)\s*(?:create\s+(?:function|procedure)|grant|revoke|copy|attach)\b|\bload_file\b|\binto\s+outfile\b/i;
// MySQL calls the function in `load_file`('…') too.
const QUOTED_LOAD_FILE = /([`"])load_file\1/gi;

const isSupported = (type: DbType, statement: string) => SUPPORTED_STATEMENT.test(statement)
  || (type === "mysql" && MYSQL_DUMP_CONTROL.test(statement))
  || (type === "postgresql" && POSTGRES_TABLE_COMMENT.test(statement));

/** The statements of an imported file that are to be run, one by one. `sqlMode` is the `sql_mode` of a MySQL connection. */
export function validateImportSql(type: DbType, sql: string, sqlMode = "") {
  if (!sql.trim()) throw new Error("SQL file is empty");
  if (Buffer.byteLength(sql, "utf8") > MAX_SQL_IMPORT_BYTES) throw new Error("SQL file is too large. Maximum size is 25 MB");
  const { code, statements: read, uncertain } = readSql(type, sql, sqlMode);
  const statements = read.map(statement => statement.text);
  if (statements.length === 0) throw new Error("No SQL statements found");
  // Where the database may read the file differently, a word counts wherever it is.
  if (OTHER_DATABASE[type].signs.test(uncertain ? sql : code)) throw new Error(OTHER_DATABASE[type].message);
  if (!statements.every(statement => isSupported(type, statement))) throw new Error("Only table import SQL is supported");
  const forbidden = FORBIDDEN_CODE.test(code)
    || (uncertain && FORBIDDEN_WORDS.test(sql))
    // In a value or comment, the quotes are hidden in the code.
    || [...sql.matchAll(QUOTED_LOAD_FILE)].some(({ index }) => code[index] === sql[index]);
  if (forbidden) throw new Error("Unsupported SQL statement in import file");
  return statements
    .filter(statement => !/^(begin|commit|rollback)\b/i.test(statement))
    .filter(statement => !(type === "mysql" && /^(?:set\s+(?:@[_a-z][\w$]*|@@(?:session\.sql_log_bin|global\.gtid_purged)\b)|lock\s+tables\b|unlock\s+tables\b)/i.test(statement)));
}

/** Runs one statement. `run` would run every statement in the text. */
function runSqliteStatement(client: any, sql: string) {
  const statement = client.prepare(sql);
  try {
    if (statement.getSQL().length !== sql.length) throw new Error("Unsupported SQL statement in import file");
    while (statement.step());
  } finally {
    statement.free();
  }
}

export function extractMySqlCreatedTables(statements: string[]) {
  const tables: string[] = [];
  const tablePattern = /^create\s+(?:temporary\s+)?table\s+(?:if\s+not\s+exists\s+)?((?:`(?:``|[^`])+`|[a-z0-9_$]+)(?:\s*\.\s*(?:`(?:``|[^`])+`|[a-z0-9_$]+))?)/i;

  for (const statement of statements) {
    const match = statement.match(tablePattern);
    if (!match) continue;
    const token = match[1].split(/\s*\.\s*/).pop()!;
    const name = token.startsWith("`") && token.endsWith("`")
      ? token.slice(1, -1).replace(/``/g, "`")
      : token;
    if (!tables.some(table => table.toLowerCase() === name.toLowerCase())) tables.push(name);
  }

  return tables;
}

export function normalizeMySqlCreateTableDefaults(statement: string, sqlMode = "") {
  if (!/^create\s+(?:temporary\s+)?table\b/i.test(statement)) return statement;

  // Looked up in the code: a column or a default inside a value is only text, and half a value must never be cut.
  const { code } = readSql("mysql", statement, sqlMode);
  let normalized = "", kept = 0;
  for (const { 0: match, 3: attributes, index } of code.matchAll(MYSQL_LARGE_VALUE_COLUMN)) {
    const value = MYSQL_DEFAULT_VALUE.exec(attributes);
    if (!value) continue;
    const from = index + match.length - attributes.length + value.index;
    normalized += statement.slice(kept, from);
    kept = from + value[0].length;
  }
  return normalized + statement.slice(kept);
}

const tableSql = tableSqlFor;

async function assertRemovedEnumValuesUnused(type: string, client: any, tableSchema: any, patch: any) {
  if (!patch.columnName || !patch.column || patch.columnName === "__new__") return;
  const currentColumn = (tableSchema.columns || []).find((column: any) => column.name === patch.columnName);
  const removed = removedEnumValues(currentColumn, patch.column.enum_values);
  if (removed.length === 0) return;
  if (type !== "postgresql" && type !== "mysql") return;

  const columnSql = quoteIdentifier(type, patch.columnName);
  if (type === "postgresql") {
    const result = await client.query(`SELECT COUNT(*)::int AS total FROM ${tableSql(type, tableSchema)} WHERE ${columnSql}::text = ANY($1::text[])`, [removed]);
    if (Number(result.rows[0]?.total || 0) > 0) throw new Error(`Enum value "${removed.join(", ")}" is used by records and cannot be removed`);
    throw new Error("Removing PostgreSQL enum values is not supported");
  }

  const isSet = String(currentColumn?.type || currentColumn?.full_type || "").toLowerCase() === "set";
  const where = isSet
    ? removed.map(() => `FIND_IN_SET(?, ${columnSql}) > 0`).join(" OR ")
    : `${columnSql} IN (${removed.map(() => "?").join(", ")})`;
  const [rows] = await client.execute(`SELECT COUNT(*) AS total FROM ${tableSql(type, tableSchema)} WHERE ${where}`, removed);
  if (Number(rows?.[0]?.total || 0) > 0) throw new Error(`Enum value "${removed.join(", ")}" is used by records and cannot be removed`);
}

async function mysqlSqlMode(type: string, client: any) {
  if (type !== "mysql") return "";
  const [rows] = await client.query("SELECT @@SESSION.sql_mode AS sql_mode");
  return String(rows?.[0]?.sql_mode ?? "");
}

export async function updateStructure(req: ExpressRequest, res: ExpressResponse) {
  const userId = (req as any).user.id;
  const { id } = req.params;
  const { table, createTable, deleteTables, truncateTables, cloneTable } = req.body;
  const tableAction = Array.isArray(deleteTables) || Array.isArray(truncateTables) || cloneTable;

  if (!table?.trim() && !createTable && !tableAction) return res.status(400).json({ error: "table name is required" });

  try {
    const catalog = await catalogsService.findCatalogById(id, userId);
    if (!catalog) return res.status(404).json({ error: "Catalog not found" });

    const info = buildCatalogConnectionInfo(catalog);
    assertWritable(info);
    const destructiveTables = Array.isArray(deleteTables) ? deleteTables : Array.isArray(truncateTables) ? truncateTables : [];
    if (destructiveTables.length) assertDestructiveAllowed(info, destructiveTables.join(", "), req.body.confirmation);
    const connector = getConnector(info.type);
    const { client, release } = await connector.connect(info);

    try {
      const schema = await fetchSchemaForClient(client, info);
      const tableSchema = createTable || tableAction ? {} : schema.find((item: any) => item.table_name === table);
      if (!createTable && !tableAction && !tableSchema) return res.status(400).json({ error: "Invalid table name" });
      if (createTable && schema.some((item: any) => item.table_name === createTable.name)) {
        return res.status(409).json({ error: "Table already exists" });
      }
      if (!createTable && !tableAction) await assertRemovedEnumValuesUnused(info.type, client, tableSchema, req.body);

      const statements = [
        ...buildStructureStatements(info.type, tableSchema, req.body, schema, await mysqlSqlMode(info.type, client)),
        ...(createTable || tableAction ? [] : buildIndexStatements(info.type, tableSchema, req.body)),
        ...(createTable || tableAction ? [] : buildConstraintStatements(info.type, tableSchema, req.body)),
      ];
      if (statements.length === 0) return res.json({ success: true });

      if (info.type === "postgresql") {
        await (client as any).query("BEGIN");
        try {
          for (const sql of statements) await (client as any).query(sql);
          await (client as any).query("COMMIT");
        } catch (err) {
          await (client as any).query("ROLLBACK");
          throw err;
        }
      } else {
        for (const sql of statements) await (client as any).execute(sql);
      }

      invalidateSchemaCache(info);
      res.json({ success: true });
    } finally {
      release();
    }
  } catch (err: any) {
    logger.error({ err }, "Error updating structure");
    const status = /Safe Mode|Type ".*" to confirm/.test(err.message) ? 403 : 500;
    res.status(status).json({ error: `Failed to update structure: ${err.message}` });
  }
}

export async function getStructureSql(req: ExpressRequest, res: ExpressResponse) {
  const userId = (req as any).user.id;
  const { id } = req.params;
  const { table } = req.body;

  if (!table?.trim()) return res.status(400).json({ error: "table name is required" });

  try {
    const catalog = await catalogsService.findCatalogById(id, userId);
    if (!catalog) return res.status(404).json({ error: "Catalog not found" });

    const info = buildCatalogConnectionInfo(catalog);
    const connector = getConnector(info.type);
    const { client, release } = await connector.connect(info);

    try {
      const schema = await fetchSchemaForClient(client, info);
      const tableSchema = schema.find((item: any) => item.table_name === table);
      if (!tableSchema) return res.status(400).json({ error: "Invalid table name" });

      if (info.type === "mysql") {
        const [rows] = await (client as any).execute(`SHOW CREATE TABLE \`${String(table).replace(/`/g, "``")}\``);
        const createTable = rows?.[0]?.["Create Table"];
        return res.json({ sql: createTable ? `${createTable};` : buildCreateTableSql(info.type, tableSchema) });
      }

      if (info.type === "sqlite") {
        // The index of a UNIQUE or PRIMARY KEY rule has no statement of its own: it is in that of the table.
        const rows = (client as any).exec("SELECT sql FROM sqlite_master WHERE type IN ('table', 'index') AND tbl_name = ? AND sql IS NOT NULL ORDER BY type DESC, rowid", [String(table)]);
        // SQLite keeps a comment at the end of a statement, which would hide the semicolon.
        const statements: string[] = (rows[0]?.values || []).map(([sql]: [string]) => /--.*$/.test(sql) ? `${sql}\n;` : `${sql};`);
        return res.json({ sql: statements.join("\n\n") || buildCreateTableSql(info.type, tableSchema) });
      }

      res.json({ sql: buildCreateTableSql(info.type, tableSchema) });
    } finally {
      release();
    }
  } catch (err: any) {
    logger.error({ err }, "Error fetching structure SQL");
    res.status(500).json({ error: `Failed to fetch structure SQL: ${err.message}` });
  }
}

export async function importStructureSql(req: ExpressRequest, res: ExpressResponse) {
  const userId = (req as any).user.id;
  const { id } = req.params;
  try {
    const catalog = await catalogsService.findCatalogById(id, userId);
    if (!catalog) return res.status(404).json({ error: "Catalog not found" });
    const info = buildCatalogConnectionInfo(catalog);
    assertDestructiveAllowed(info, "IMPORT", req.body.confirmation);
    const connector = getConnector(info.type);
    const { client, release } = await connector.connect(info);
    try {
      const sqlMode = await mysqlSqlMode(info.type, client);
      const statements = validateImportSql(info.type, String(req.body.sql || ""), sqlMode);
      if (info.type === "postgresql") {
        await (client as any).query("BEGIN");
        try {
          // The way the file was read and checked.
          await (client as any).query("SET LOCAL standard_conforming_strings = on");
          // PostgreSQL refuses a second statement in an extended query.
          for (const text of statements) await (client as any).query({ text, queryMode: "extended" });
          await (client as any).query("COMMIT");
        } catch (err) {
          await (client as any).query("ROLLBACK");
          throw err;
        }
      } else if (info.type === "mysql") {
        const existingTables = new Set(
          (await getConnector(info.type).fetchSchema(client, info)).map((table: any) => String(table.table_name).toLowerCase()),
        );
        const createdTables = extractMySqlCreatedTables(statements);
        const executableStatements = statements.map(statement => normalizeMySqlCreateTableDefaults(statement, sqlMode));
        try {
          // A SET NAMES in an earlier file stays on a connection that is used again.
          await (client as any).execute("SET character_set_client = utf8mb4");
          await (client as any).execute("SET FOREIGN_KEY_CHECKS=0");
          for (const sql of executableStatements) await (client as any).execute(sql);
        } catch (err) {
          await (client as any).execute("SET FOREIGN_KEY_CHECKS=0");
          for (const table of [...createdTables].reverse()) {
            if (!existingTables.has(table.toLowerCase())) {
              await (client as any).execute(`DROP TABLE IF EXISTS ${quoteIdentifier("mysql", table)}`);
            }
          }
          throw err;
        } finally {
          // A file that stops halfway leaves its own settings behind in this pooled session, and TIMESTAMP values depend on them.
          await (client as any).execute("SET FOREIGN_KEY_CHECKS=1, time_zone=DEFAULT, sql_mode=DEFAULT");
        }
      } else {
        await changeSqliteFile(info.database, db => {
          for (const sql of statements) runSqliteStatement(db, sql);
        });
      }
      invalidateSchemaCache(info);
      res.json({ success: true, statements: statements.length });
    } finally {
      release();
    }
  } catch (err: any) {
    logger.error({ err }, "Error importing SQL");
    const status = /Safe Mode|Type ".*" to confirm/.test(err.message) ? 403 : 400;
    res.status(status).json({ error: err.message || "Failed to import SQL" });
  }
}
