import { isUtf8 } from "node:buffer";
import { Request as ExpressRequest, Response as ExpressResponse } from "express";
import { fetchSchemaForClient, getConnector, invalidateSchemaCache } from "../../lib/db-connectors/registry.js";
import { connectMysqlBytes } from "../../lib/db-connectors/mysql.js";
import { changeSqliteFile } from "../../lib/db-connectors/sqlite.js";
import { buildCatalogConnectionInfo } from "./middleware.js";
import { assertDestructiveAllowed, assertWritable } from "../../lib/db-connectors/security.js";
import * as catalogsService from "./catalogs.service.js";
import { quoteIdentifier, tableSqlFor } from "./record-helpers.js";
import { buildConstraintStatements, buildCreateTableSql, buildStructureStatements, removedEnumValues } from "./structure-helpers.js";
import { buildIndexStatements } from "./structure-index.js";
import { isPlainUtf8, sendCharsets, unreadableFile, type MySqlCharset } from "./mysql-import-charset.js";
import { settingsToRun } from "./mysql-settings.js";
import { readSql, type SqlStatement } from "./sql-reader.js";
import type { ConnectionInfo, DbType } from "../../lib/db-connectors/types.js";
import { logger } from "../../lib/logger.js";

export const MAX_SQL_IMPORT_BYTES = 25 * 1024 * 1024;
// These read code from readSql in which `hideNested` has hidden what is inside the parentheses of a column.
const MYSQL_LARGE_VALUE_COLUMN = /[(,]\s*(?:`~*`|"~*"|[^\s`"'(),~]+\s)\s*(?:(?:tiny|medium|long)?(?:text|blob)|json|geometry|point|linestring|polygon|multipoint|multilinestring|multipolygon|geometrycollection)\b((?:[^(),]+|\(~*\))*)/gi;
// A default that is not in parentheses. MySQL accepts DEFAULT (…) on these columns.
const MYSQL_PLAIN_DEFAULT = /\bdefault\b(?!\s*\()\s*(?:(?:_\w+|[nxb])?(?:\s*(?:'~*'|"~*"))+|[^\s(),]+(?:\s*\(~*\))?)/i;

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
const MYSQL_STATEMENT = /^(?:(?:un)?lock\s+tables|start\s+transaction)\b/i;
const POSTGRES_STATEMENT = /^(?:comment\s+on\s+table|start\s+transaction)\b/i;
const NOT_RUN = /^(?:begin|commit|rollback|start\s+transaction|(?:un)?lock\s+tables)\b/i;
// In /*!50000grant … */, the word follows the version of the comment.
const FORBIDDEN_WORDS = /(?:\b|!\d+)(create\s+function|create\s+procedure|grant|revoke|copy\s+|attach\s+database|load_file|into\s+outfile)\b/i;
// The same words, for code without values and names: a statement is forbidden where it starts, a function or clause anywhere.
const FORBIDDEN_CODE = /(?:^|;)\s*(?:create\s+(?:function|procedure)|grant|revoke|copy|attach)\b|\bload_file\b|\binto\s+outfile\b/i;
// MySQL calls the function in `load_file`('…') too.
const QUOTED_LOAD_FILE = /([`"])load_file\1/gi;

const isSupported = (type: DbType, statement: string) => SUPPORTED_STATEMENT.test(statement)
  || (type === "mysql" && MYSQL_STATEMENT.test(statement))
  || (type === "postgresql" && POSTGRES_STATEMENT.test(statement));

/** The statements of an imported file. Throws when one of them may not be run. */
function checkedStatements(type: DbType, sql: string, sqlMode: string) {
  if (!sql.trim()) throw new Error("SQL file is empty");
  const { code, statements, uncertain } = readSql(type, sql, sqlMode);
  if (statements.length === 0) throw new Error("No SQL statements found");
  // Where the database may read the file differently, a word counts wherever it is.
  if (OTHER_DATABASE[type].signs.test(uncertain ? sql : code)) throw new Error(OTHER_DATABASE[type].message);
  if (!statements.every(({ text, settings }) => settings || isSupported(type, text))) throw new Error("Only table import SQL is supported");
  const forbidden = FORBIDDEN_CODE.test(code)
    || (uncertain && FORBIDDEN_WORDS.test(sql))
    // In a value or comment, the quotes are hidden in the code.
    || [...sql.matchAll(QUOTED_LOAD_FILE)].some(({ index }) => code[index] === sql[index]);
  if (forbidden) throw new Error("Unsupported SQL statement in import file");
  return statements;
}

/** What to run for a statement of the file, or '' for nothing. */
function sqlToRun(type: DbType, { text, settings, sqlMode }: SqlStatement) {
  if (NOT_RUN.test(text)) return "";
  if (settings) return settingsToRun(settings);
  return type === "mysql" ? normalizeMySqlCreateTableDefaults(text, sqlMode) : text;
}

/** The statements of an imported file that are to be run, one by one. `sqlMode` is the `sql_mode` of a MySQL connection. */
export function validateImportSql(type: DbType, sql: string, sqlMode = "") {
  if (Buffer.byteLength(sql, "utf8") > MAX_SQL_IMPORT_BYTES) throw new Error("SQL file is too large. Maximum size is 25 MB");
  return checkedStatements(type, sql, sqlMode).map(statement => sqlToRun(type, statement)).filter(Boolean);
}

/** A statement to run. With a `charset`, each character of `sql` is one byte of the file, in that character set. */
export type ImportStatement = { sql: string; charset?: MySqlCharset };

/**
 * Reads an imported file without changing a byte of it (BUG-206), or throws before anything is run. mysqldump writes
 * binary values as they are and can write text in latin1, so a MySQL file does not have to be UTF-8.
 */
export function readImportFile(type: DbType, file: Buffer, sqlMode = ""): ImportStatement[] {
  if (file.length > MAX_SQL_IMPORT_BYTES) throw new Error("SQL file is too large. Maximum size is 25 MB");
  if (isUtf8(file)) {
    const statements = checkedStatements(type, new TextDecoder().decode(file), sqlMode);
    if (type !== "mysql" || isPlainUtf8(statements)) return statements.map(statement => ({ sql: sqlToRun(type, statement) })).filter(({ sql }) => sql);
  } else if (type !== "mysql" || /^(?:\xff\xfe|\xfe\xff)/.test(file.toString("latin1", 0, 2))) {
    throw unreadableFile("The file is not UTF-8 text");
  }
  const statements = checkedStatements(type, file.toString("latin1").replace(/^\xef\xbb\xbf/, ""), sqlMode);
  const charsets = sendCharsets(statements);
  return statements.map((statement, i) => ({ sql: sqlToRun(type, statement), charset: charsets[i] })).filter(({ sql }) => sql);
}

/** The tables that the file creates, with their names as text. */
function createdTables(statements: ImportStatement[]) {
  const text = ({ sql, charset }: ImportStatement) =>
    charset ? new TextDecoder(charset === "latin1" ? "windows-1252" : "utf-8").decode(Buffer.from(sql, "latin1")) : sql;
  return extractMySqlCreatedTables(statements.filter(({ sql }) => /^create\b/i.test(sql)).map(text));
}

/** Runs the statements. `client` stays usable for text, because a file with bytes gets a connection of its own. */
async function runMysqlImport(client: any, info: ConnectionInfo, statements: ImportStatement[], sqlMode: string) {
  const session: any = statements.some(({ charset }) => charset) ? await connectMysqlBytes(info, sqlMode) : client;
  try {
    let current = "";
    await session.execute("SET FOREIGN_KEY_CHECKS=0");
    for (const { sql, charset = "utf8mb4" } of statements) {
      // The way the file was read and checked. The connection may have been used before.
      if (charset !== current) await session.execute(`SET character_set_client = ${charset}, character_set_connection = ${charset}`);
      current = charset;
      await session.execute(sql);
    }
  } finally {
    // The settings of the file end with this session.
    if (session !== client) session.destroy();
  }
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

/** Hides what is inside the parentheses of a column, such as an expression or a length. The result has the same length. */
function hideNested(code: string) {
  let depth = 0;
  return code.replace(/[()]|[^()]+/g, part => {
    if (part === ")") depth -= 1;
    const shown = depth < 2 ? part : "~".repeat(part.length);
    if (part === "(") depth += 1;
    return shown;
  });
}

/** Leaves out the plain defaults that MySQL refuses on a column with a large value, such as `text DEFAULT 'abc'`. */
export function normalizeMySqlCreateTableDefaults(statement: string, sqlMode = "") {
  if (!/^create\s+(?:temporary\s+)?table\b/i.test(statement)) return statement;

  // Looked up in the code: a column or a default inside a value is only text, and half a value must never be cut.
  const code = hideNested(readSql("mysql", statement, sqlMode).code);
  let normalized = "", kept = 0;
  for (const { 0: match, 1: attributes, index } of code.matchAll(MYSQL_LARGE_VALUE_COLUMN)) {
    const value = MYSQL_PLAIN_DEFAULT.exec(attributes);
    if (!value) continue;
    const start = index + match.length - attributes.length + value.index;
    // Only spaces go too. A comment before the default stays whole, with the line end that closes it.
    let from = start;
    while (/[ \t]/.test(statement[from - 1])) from -= 1;
    normalized += statement.slice(kept, from);
    kept = start + value[0].length;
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
      const statements = readImportFile(info.type, Buffer.from(String(req.body.file || ""), "base64"), sqlMode);
      if (info.type === "postgresql") {
        await (client as any).query("BEGIN");
        try {
          // The way the file was read and checked.
          await (client as any).query("SET LOCAL standard_conforming_strings = on");
          // PostgreSQL refuses a second statement in an extended query.
          for (const { sql: text } of statements) await (client as any).query({ text, queryMode: "extended" });
          await (client as any).query("COMMIT");
        } catch (err) {
          await (client as any).query("ROLLBACK");
          throw err;
        }
      } else if (info.type === "mysql") {
        const existingTables = new Set(
          (await getConnector(info.type).fetchSchema(client, info)).map((table: any) => String(table.table_name).toLowerCase()),
        );
        const created = createdTables(statements);
        try {
          await runMysqlImport(client, info, statements, sqlMode);
        } catch (err) {
          await (client as any).execute("SET character_set_client = utf8mb4");
          await (client as any).execute("SET FOREIGN_KEY_CHECKS=0");
          for (const table of created.reverse()) {
            if (!existingTables.has(table.toLowerCase())) {
              await (client as any).execute(`DROP TABLE IF EXISTS ${quoteIdentifier("mysql", table)}`);
            }
          }
          throw err;
        } finally {
          // The settings of the file end with this session. In the pool, the next request would get them.
          (client as any).destroy();
        }
      } else {
        await changeSqliteFile(info.database, db => {
          for (const { sql } of statements) runSqliteStatement(db, sql);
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
