import mysql from "mysql2/promise";
import type { ConnectionInfo, ConnectorClient, TableSchema, DbConnector } from "./types.js";
import { quoteIdentifier } from "../../routes/connections/record-helpers.js";
import { readMysqlIndex } from "./index-definition.js";
import { readMysqlDefault } from "./mysql-default.js";
import { mysqlExpressionSql } from "./mysql-expression.js";
import { tlsOptions } from "./security.js";

const pools = new Map<string, mysql.Pool>();

const connectionConfig = (info: ConnectionInfo) => ({
  host: info.host || "localhost",
  port: info.port || 3306,
  user: info.user || "root",
  password: info.password || "",
  database: info.database,
  connectTimeout: 5000,
  // BIGINT beyond Number.MAX_SAFE_INTEGER comes back as exact text; smaller values stay numbers.
  supportBigNumbers: true,
  ssl: tlsOptions(info),
});

function getPool(info: ConnectionInfo) {
  const key = JSON.stringify(info);
  let pool = pools.get(key);
  if (!pool) {
    pool = mysql.createPool({
      ...connectionConfig(info),
      connectionLimit: 4,
    });
    pools.set(key, pool);
  }
  return pool;
}

/** The parser of each FULLTEXT index that names one. MySQL tells it only in SHOW CREATE TABLE, which not every user may run. */
async function fulltextParsers(conn: mysql.Connection, table: string): Promise<Record<string, string>> {
  try {
    const [rows] = await conn.execute(`SHOW CREATE TABLE ${quoteIdentifier("mysql", table)}`);
    const sql = String((rows as any[])[0]["Create Table"]);
    const named = sql.matchAll(/^ +FULLTEXT KEY [`"](.+?)[`"] \(.* WITH PARSER [`"](.+?)[`"] \*\/ ?,?$/gm);
    return Object.fromEntries([...named].map(([, index, parser]) => [index, parser]));
  } catch {
    return {};
  }
}

/**
 * A connection of its own on which each character of a statement is sent as one byte, for a file whose text is in more
 * than one character set. The caller sets `character_set_client` for what it sends, and has to destroy the connection.
 */
export async function connectMysqlBytes(info: ConnectionInfo, sqlMode: string): Promise<mysql.Connection> {
  const conn = await mysql.createConnection({
    ...connectionConfig(info),
    database: undefined,
    charset: "LATIN1_SWEDISH_CI",
    // Without this, mysql2 hears of a new character_set_client and encodes the next statements in that character set.
    flags: ["-SESSION_TRACK"],
  });
  try {
    // The name of the database can have characters that latin1 does not have.
    await conn.query("SET character_set_client = utf8mb4");
    await conn.query(Buffer.from(`USE ${quoteIdentifier("mysql", info.database)}`).toString("latin1"));
    await conn.execute("SET SESSION sql_mode = ?", [sqlMode]);
    const [rows] = await conn.execute<mysql.RowDataPacket[]>("SELECT HEX(_binary '\xe6\xff') AS sent");
    if (rows[0].sent !== "E6FF") throw new Error("The MySQL driver changes the bytes of the file. Nothing was imported");
    return conn;
  } catch (error) {
    conn.destroy();
    throw error;
  }
}

export const mysqlConnector: DbConnector = {
  async connect(info: ConnectionInfo): Promise<ConnectorClient> {
    const conn = await getPool(info).getConnection();
    const readOnly = info.safeMode === "read-only" ? 1 : 0;
    try {
      try {
        await conn.execute(`SET SESSION transaction_read_only = ${readOnly}`);
      } catch {
        await conn.execute(`SET SESSION tx_read_only = ${readOnly}`);
      }
      try {
        await conn.execute(`SET SESSION MAX_EXECUTION_TIME = ${Math.min(Math.max(Number(info.queryTimeoutMs) || 30_000, 1_000), 600_000)}`);
      } catch {
        // MariaDB and older MySQL variants may not expose MAX_EXECUTION_TIME.
      }
    } catch (error) {
      conn.release();
      throw error;
    }
    return {
      client: conn,
      release: () => conn.release(),
      cancel: async () => {
        const cancelConnection = await mysql.createConnection(connectionConfig(info));
        try { await cancelConnection.query(`KILL QUERY ${Number(conn.threadId)}`); }
        finally { await cancelConnection.end(); }
      },
    };
  },

  async test(info: ConnectionInfo): Promise<string> {
    const start = Date.now();
    const conn = await mysql.createConnection({
      ...connectionConfig(info),
    });
    await conn.end();
    return `OK (${Date.now() - start}ms)`;
  },

  async fetchSchema(client: any, info: ConnectionInfo): Promise<TableSchema[]> {
    const conn = client as mysql.Connection;
    const [tables] = await conn.execute(`
      SELECT
        t.TABLE_NAME AS table_name,
        t.TABLE_SCHEMA AS table_schema,
        t.TABLE_COMMENT AS table_comment,
        @@SESSION.sql_mode AS sql_mode,
        (
          SELECT JSON_ARRAYAGG(
            JSON_OBJECT(
              'name', c.COLUMN_NAME,
              'type', c.DATA_TYPE,
              'full_type', c.COLUMN_TYPE,
              'character_set', c.CHARACTER_SET_NAME,
              'collation', c.COLLATION_NAME,
              'column_default', c.COLUMN_DEFAULT,
              'extra', c.EXTRA,
              'comment', c.COLUMN_COMMENT,
              'is_pk', c.COLUMN_KEY = 'PRI',
              'is_nullable', c.IS_NULLABLE = 'YES',
              'sort_order', c.ORDINAL_POSITION,
              'max_length', c.CHARACTER_MAXIMUM_LENGTH,
              'numeric_precision', c.NUMERIC_PRECISION,
              'numeric_scale', c.NUMERIC_SCALE,
              'is_generated', c.GENERATION_EXPRESSION <> '',
              'enum_values', CASE
                WHEN c.DATA_TYPE IN ('enum', 'set') THEN c.COLUMN_TYPE
                ELSE NULL
              END
            )
          )
          FROM information_schema.COLUMNS c
          WHERE c.TABLE_SCHEMA = t.TABLE_SCHEMA
            AND c.TABLE_NAME = t.TABLE_NAME
        ) AS columns,
        COALESCE(
          (SELECT JSON_ARRAYAGG(
            JSON_OBJECT(
              'column', kcu.COLUMN_NAME,
              'ref_schema', NULLIF(kcu.REFERENCED_TABLE_SCHEMA, kcu.TABLE_SCHEMA),
              'ref_table', kcu.REFERENCED_TABLE_NAME,
              'ref_column', kcu.REFERENCED_COLUMN_NAME,
              'constraint_name', kcu.CONSTRAINT_NAME,
              'on_delete', rc.DELETE_RULE,
              'on_update', rc.UPDATE_RULE
            )
          )
          FROM information_schema.KEY_COLUMN_USAGE kcu
          LEFT JOIN information_schema.REFERENTIAL_CONSTRAINTS rc
            ON rc.CONSTRAINT_SCHEMA = kcu.CONSTRAINT_SCHEMA
            AND rc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
          WHERE kcu.TABLE_SCHEMA = t.TABLE_SCHEMA
            AND kcu.TABLE_NAME = t.TABLE_NAME
            AND kcu.REFERENCED_TABLE_NAME IS NOT NULL),
          JSON_ARRAY()
        ) AS foreign_keys,
        COALESCE(
          (SELECT JSON_ARRAYAGG(
            JSON_OBJECT(
              'name', s.INDEX_NAME,
              'algorithm', s.INDEX_TYPE,
              'is_unique', s.NON_UNIQUE = 0,
              'is_primary', s.INDEX_NAME = 'PRIMARY',
              'is_visible', s.IS_VISIBLE = 'YES',
              'comment', s.INDEX_COMMENT,
              'parts', s.parts
            )
          )
          FROM (
            SELECT INDEX_NAME, INDEX_TYPE, NON_UNIQUE, IS_VISIBLE, INDEX_COMMENT, JSON_ARRAYAGG(JSON_OBJECT(
              'position', SEQ_IN_INDEX,
              'column', COLUMN_NAME,
              'expression', EXPRESSION,
              'length', SUB_PART,
              'is_descending', COLLATION = 'D'
            )) AS parts
            FROM information_schema.STATISTICS
            WHERE TABLE_SCHEMA = t.TABLE_SCHEMA
              AND TABLE_NAME = t.TABLE_NAME
            GROUP BY INDEX_NAME, INDEX_TYPE, NON_UNIQUE, IS_VISIBLE, INDEX_COMMENT
          ) s),
          JSON_ARRAY()
        ) AS indexes,
        COALESCE((
          SELECT JSON_ARRAYAGG(JSON_OBJECT('name', tc.CONSTRAINT_NAME, 'expression', cc.CHECK_CLAUSE))
          FROM information_schema.TABLE_CONSTRAINTS tc
          JOIN information_schema.CHECK_CONSTRAINTS cc
            ON cc.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA
            AND cc.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
          WHERE tc.TABLE_SCHEMA = t.TABLE_SCHEMA
            AND tc.TABLE_NAME = t.TABLE_NAME
            AND tc.CONSTRAINT_TYPE = 'CHECK'
        ), JSON_ARRAY()) AS checks
      FROM information_schema.TABLES t
      WHERE t.TABLE_SCHEMA = ?
        AND t.TABLE_TYPE = 'BASE TABLE'
      ORDER BY t.TABLE_NAME
    `, [info.database]);
    for (const row of tables as any[]) {
      if ((row.indexes || []).some((index: any) => index.algorithm === "FULLTEXT")) row.parsers = await fulltextParsers(conn, row.table_name);
    }
    return (tables as any[]).map((row: any) => ({
      table_name: row.table_name,
      table_schema: row.table_schema,
      comment: row.table_comment || null,
      columns: (row.columns || []).map((column: any) => readMysqlDefault(column, row.sql_mode)),
      foreign_keys: (row.foreign_keys || []).map(({ ref_schema, ...key }: any) =>
        ref_schema ? { ...key, ref_schema, ref_table: `${ref_schema}.${key.ref_table}` } : key),
      indexes: (row.indexes || []).map((index: any) => readMysqlIndex(index, row.table_name, row.sql_mode, row.parsers?.[index.name])),
      checks: (row.checks || []).map((check: any) => ({ ...check, expression: mysqlExpressionSql(check.expression, row.sql_mode) })),
    }));
  },
};
