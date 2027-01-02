import pg from "pg";
import type { ConnectionInfo, ConnectorClient, TableSchema, DbConnector } from "./types.js";
import { readPostgresqlIndex } from "./index-definition.js";
import { tlsOptions } from "./security.js";
import { logger } from "../logger.js";

const pools = new Map<string, pg.Pool>();
/** A host that does not answer would otherwise keep a test waiting for minutes. Long enough for a server that has to wake up. */
const TEST_TIMEOUT_MS = 10_000;

// An idle pooled client can be closed by the server (restart, network drop, pg_terminate_backend, DROP DATABASE
// WITH (FORCE)). pg emits that on the Pool; without a listener Node treats it as an unhandled 'error' and the
// whole API process exits. The pool already discards the dead client, so logging is enough.
const keepProcessAlive = (pool: pg.Pool) => {
  pool.on("error", err => logger.warn({ err: err.message }, "Idle PostgreSQL client closed by the server"));
  return pool;
};

const connectionConfig = (info: ConnectionInfo) => ({
  host: info.host || "localhost",
  port: info.port || 5432,
  user: info.user || "postgres",
  password: info.password || "",
  database: info.database,
  ssl: tlsOptions(info),
});

function getPool(info: ConnectionInfo) {
  const key = JSON.stringify(info);
  let pool = pools.get(key);
  if (!pool) {
    pool = keepProcessAlive(new pg.Pool({
      ...connectionConfig(info),
      max: 4,
      idleTimeoutMillis: 30_000,
      statement_timeout: info.queryTimeoutMs || 30_000,
      query_timeout: info.queryTimeoutMs || 30_000,
    }));
    pools.set(key, pool);
  }
  return pool;
}

/**
 * The `table_name` of a table. Non-public tables are keyed as schema.table so same-named tables in different schemas stay distinct.
 * shortcut: a public table literally named "a.b" would collide with table b in schema a; rare, upgrade to a separate key field if it appears.
 */
export const postgresqlTableKey = (schema: string, table: string) => schema && schema !== "public" ? `${schema}.${table}` : table;

export const postgresqlConnector: DbConnector = {
  async connect(info: ConnectionInfo): Promise<ConnectorClient> {
    const pool = getPool(info);
    const client = await pool.connect();
    try {
      // The text of a date, an interval and a float depends on settings of the server; these give text that every server reads the same way.
      await client.query(`SET SESSION CHARACTERISTICS AS TRANSACTION ${info.safeMode === "read-only" ? "READ ONLY" : "READ WRITE"}; SET datestyle = ISO; SET intervalstyle = postgres; SET extra_float_digits = 3`);
    } catch (error) {
      client.release();
      throw error;
    }
    return {
      client,
      release: () => client.release(),
      cancel: async () => {
        const cancelClient = new pg.Client(connectionConfig(info));
        await cancelClient.connect();
        try { await cancelClient.query("SELECT pg_cancel_backend($1)", [(client as any).processID]); }
        finally { await cancelClient.end(); }
      },
    };
  },

  async test(info: ConnectionInfo): Promise<string> {
    const start = Date.now();
    const pool = keepProcessAlive(new pg.Pool({
      ...connectionConfig(info),
      max: 2,
      idleTimeoutMillis: 5000,
      connectionTimeoutMillis: TEST_TIMEOUT_MS,
    }));
    try {
      (await pool.connect()).release();
    } finally {
      await pool.end();
    }
    return `OK (${Date.now() - start}ms)`;
  },

  async fetchSchema(client: any, _info: ConnectionInfo): Promise<TableSchema[]> {
    const pgClient = client as pg.PoolClient;
    const result = await pgClient.query(`
      WITH table_data AS (
        SELECT
          t.table_name,
          t.table_schema,
          obj_description(format('%I.%I', t.table_schema, t.table_name)::regclass, 'pg_class') AS table_comment,
          (
            SELECT json_agg(
              json_build_object(
                'name', c.column_name,
                'type', CASE WHEN c.data_type = 'USER-DEFINED' THEN c.udt_name ELSE c.data_type END,
                'full_type', pg_catalog.format_type(a.atttypid, a.atttypmod),
                'collation', c.collation_name,
                'column_default', c.column_default,
                'default_sql', c.column_default,
                'extra', CASE
                  WHEN c.is_identity = 'YES' THEN 'identity'
                  WHEN c.is_generated = 'ALWAYS' THEN 'generated'
                  ELSE ''
                END,
                -- PostgreSQL 11 and older do not have attgenerated, so it is read by name.
                'generated_sql', CASE
                  WHEN c.is_identity = 'YES' THEN 'GENERATED ' || c.identity_generation || ' AS IDENTITY'
                  WHEN c.is_generated = 'ALWAYS' THEN 'GENERATED ALWAYS AS (' || c.generation_expression || ') ' || CASE to_jsonb(a) ->> 'attgenerated' WHEN 'v' THEN 'VIRTUAL' ELSE 'STORED' END
                END,
                'comment', col_description(cl.oid, a.attnum),
                'is_pk', EXISTS (SELECT 1 FROM pg_constraint pk WHERE pk.conrelid = cl.oid AND pk.contype = 'p' AND a.attnum = ANY (pk.conkey)),
                'is_nullable', c.is_nullable = 'YES',
                'sort_order', c.ordinal_position,
                'max_length', c.character_maximum_length,
                'numeric_precision', c.numeric_precision,
                'numeric_scale', c.numeric_scale,
                'is_generated', c.is_generated = 'ALWAYS' OR c.is_identity = 'YES',
                'enum_values', (
                  SELECT json_agg(e.enumlabel ORDER BY e.enumsortorder)
                  FROM pg_type pt
                  JOIN pg_enum e ON e.enumtypid = pt.oid
                  JOIN pg_namespace pn ON pn.oid = pt.typnamespace
                  WHERE pt.typname = c.udt_name
                    AND pn.nspname = c.udt_schema
                )
              ) ORDER BY c.ordinal_position
            )
            FROM information_schema.columns c
            JOIN pg_catalog.pg_namespace n ON n.nspname = c.table_schema
            JOIN pg_catalog.pg_class cl ON cl.relnamespace = n.oid AND cl.relname = c.table_name
            JOIN pg_catalog.pg_attribute a ON a.attrelid = cl.oid AND a.attname = c.column_name AND a.attnum > 0 AND NOT a.attisdropped
            WHERE c.table_schema = t.table_schema
              AND c.table_name = t.table_name
          ) AS columns
        FROM information_schema.tables t
        WHERE t.table_schema NOT IN ('pg_catalog', 'information_schema')
          AND t.table_type = 'BASE TABLE'
      ),
      check_data AS (
        -- pg_constraint, not information_schema: the latter also lists implicit NOT NULL rows named like 2200_123_1_not_null.
        SELECT ns.nspname AS table_schema, cl.relname AS table_name,
          json_agg(json_build_object('name', con.conname, 'expression', pg_get_expr(con.conbin, con.conrelid)) ORDER BY con.conname) AS checks
        FROM pg_constraint con
        JOIN pg_class cl ON cl.oid = con.conrelid
        JOIN pg_namespace ns ON ns.oid = cl.relnamespace
        WHERE con.contype = 'c'
          AND ns.nspname NOT IN ('pg_catalog', 'information_schema')
        GROUP BY ns.nspname, cl.relname
      )
      SELECT
        td.table_name,
        td.table_schema,
        td.table_comment,
        td.columns,
        COALESCE(
          -- pg_constraint, not information_schema: the latter only has the name of a constraint, which is unique per table,
          -- so two tables with a foreign key of the same name got each other's targets. It also hides keys from logins
          -- that do not own the tables. Looked up per table, because the keys of all tables would be read again for each one.
          (SELECT json_agg(json_strip_nulls(json_build_object(
            'column', source.attname,
            'ref_schema', target_ns.nspname,
            'ref_table', target_table.relname,
            'ref_column', target.attname,
            'constraint_name', fk.conname,
            'on_delete', CASE fk.confdeltype WHEN 'c' THEN 'CASCADE' WHEN 'n' THEN 'SET NULL' WHEN 'd' THEN 'SET DEFAULT' WHEN 'r' THEN 'RESTRICT' ELSE 'NO ACTION' END,
            'on_update', CASE fk.confupdtype WHEN 'c' THEN 'CASCADE' WHEN 'n' THEN 'SET NULL' WHEN 'd' THEN 'SET DEFAULT' WHEN 'r' THEN 'RESTRICT' ELSE 'NO ACTION' END,
            'deferrable', CASE WHEN fk.condeferred THEN 'DEFERRABLE INITIALLY DEFERRED' WHEN fk.condeferrable THEN 'DEFERRABLE' END
          )) ORDER BY fk.conname, pair.position)
          FROM pg_constraint fk
          CROSS JOIN LATERAL unnest(fk.conkey, fk.confkey) WITH ORDINALITY AS pair(source_attnum, target_attnum, position)
          JOIN pg_attribute source ON source.attrelid = fk.conrelid AND source.attnum = pair.source_attnum
          JOIN pg_attribute target ON target.attrelid = fk.confrelid AND target.attnum = pair.target_attnum
          JOIN pg_class target_table ON target_table.oid = fk.confrelid
          JOIN pg_namespace target_ns ON target_ns.oid = target_table.relnamespace
          WHERE fk.contype = 'f'
            AND fk.conrelid = format('%I.%I', td.table_schema, td.table_name)::regclass
            -- The record editor offers the rows of the referenced table instead of a text field, so the login must be able to read them.
            AND has_schema_privilege(target_ns.oid, 'USAGE')
            AND has_table_privilege(target_table.oid, 'SELECT')
            -- A key to a partitioned table has a hidden copy for each partition of that table, owned by the key itself.
            AND NOT EXISTS (
              SELECT 1 FROM pg_depend part
              WHERE part.classid = 'pg_constraint'::regclass AND part.objid = fk.oid
                AND part.refclassid = 'pg_constraint'::regclass AND part.deptype = 'i'
            )),
          '[]'::json
        ) AS foreign_keys,
        COALESCE(
          (SELECT json_agg(json_build_object(
            'name', ci.relname,
            'algorithm', am.amname,
            'is_unique', ix.indisunique,
            'is_primary', ix.indisprimary,
            'columns', parts.columns,
            'columns_sql', parts.columns_sql,
            'index_sql', pg_get_indexdef(ix.indexrelid),
            'options', array_to_string(ci.reloptions, ', '),
            'constraint_sql', 'ALTER TABLE ' || quote_ident(ns.nspname) || '.' || quote_ident(ct.relname) || ' ADD CONSTRAINT ' || quote_ident(con.conname),
            'constraint_rule', pg_get_constraintdef(con.oid)
          ) ORDER BY ci.relname)
          FROM pg_index ix
          JOIN pg_class ct ON ct.oid = ix.indrelid
          JOIN pg_namespace ns ON ns.oid = ct.relnamespace
          JOIN pg_class ci ON ci.oid = ix.indexrelid
          JOIN pg_am am ON am.oid = ci.relam
          -- Not a foreign key, which names the index that it needs in conindid. PostgreSQL looks up conrelid by index.
          LEFT JOIN pg_constraint con ON con.conrelid = ix.indrelid AND con.conindid = ix.indexrelid AND con.contype IN ('p', 'u', 'x')
          CROSS JOIN LATERAL (
            SELECT json_agg(a.attname ORDER BY cols.ordinality) AS columns,
              string_agg(quote_ident(a.attname), ', ' ORDER BY cols.ordinality) AS columns_sql
            FROM unnest(ix.indkey) WITH ORDINALITY AS cols(attnum, ordinality)
            JOIN pg_attribute a ON a.attrelid = ct.oid AND a.attnum = cols.attnum
          ) parts
          WHERE ns.nspname = td.table_schema
            AND ct.relname = td.table_name),
          '[]'::json
        ) AS indexes,
        COALESCE(cd.checks, '[]'::json) AS checks
      FROM table_data td
      LEFT JOIN check_data cd
        ON cd.table_schema = td.table_schema
        AND cd.table_name = td.table_name
      ORDER BY td.table_name
    `);
    return result.rows.map((row: any) => ({
      table_name: postgresqlTableKey(row.table_schema, row.table_name),
      base_name: row.table_name,
      table_schema: row.table_schema,
      comment: row.table_comment || null,
      columns: row.columns || [],
      foreign_keys: (row.foreign_keys || []).map(({ ref_schema, ...fk }: any) => ({ ...fk, ref_table: postgresqlTableKey(ref_schema, fk.ref_table) })),
      indexes: (row.indexes || []).map(readPostgresqlIndex),
      checks: row.checks || [],
    }));
  },
};
