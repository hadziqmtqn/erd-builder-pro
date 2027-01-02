import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { EXPORT_TIME_ZONE, foreignKeysSql, identityOverride, insertColumns, insertStatement, type ForeignKeySql } from "../../../src/lib/db-row-export.js";
import { quoteTableName } from "../../../src/components/db-connect/data-viewer-utils.js";
import { invalidateSchemaCache } from "./registry.js";
import { postgresqlConnector } from "./postgresql.js";
import type { ConnectionInfo } from "./types.js";

const state = vi.hoisted(() => ({ info: {} as any }));
vi.mock("../../routes/connections/catalogs.service.js", () => ({ findCatalogById: async () => ({ id: 1 }) }));
vi.mock("../../routes/connections/middleware.js", () => ({ buildCatalogConnectionInfo: () => state.info }));

const { getSequenceValues, getStructureSql, importStructureSql, queryRecords, updateStructure } = await import("../../routes/connections/catalogs.controller.js");

const suite = process.env.DB_CLIENT_INTEGRATION === "1" ? describe : describe.skip;
const account: ConnectionInfo = {
  type: "postgresql", host: "127.0.0.1", port: Number(process.env.DB_CLIENT_PG_PORT || 55432),
  user: "erdbpro_test", password: "erdbpro_test", database: "dbclient_test", sslMode: "disable",
};
const source = { ...account, database: "dbclient_table_sql" };
const empty = { ...account, database: "dbclient_table_sql_empty" };

/** Calls a controller for a database and gives the body as the browser reads it, after JSON. */
async function call(info: ConnectionInfo, controller: typeof queryRecords, body: object) {
  state.info = info;
  let answer: any;
  const res: any = { statusCode: 200, status(code: number) { this.statusCode = code; return this; }, json(value: unknown) { answer = JSON.parse(JSON.stringify(value)); } };
  await controller({ user: { id: "u1" }, params: { id: "1" }, body } as any, res);
  if (res.statusCode !== 200) throw new Error(answer.error);
  return answer;
}

async function schemaOf(info: ConnectionInfo) {
  invalidateSchemaCache(info);
  const { client, release } = await postgresqlConnector.connect(info);
  return postgresqlConnector.fetchSchema(client, info).finally(release);
}

/** The file of a SQL export with structure and contents, put together as the dialog does. */
async function exportFile(names: string[], info = source) {
  const schema = await schemaOf(info);
  const parts: string[] = [];
  const keys: ForeignKeySql[] = [];
  for (const name of names) {
    const table = schema.find(item => item.table_name === name)!;
    const { sql, foreign_keys } = await call(info, getStructureSql, { table: name });
    parts.push(sql, "\n");
    keys.push(...foreign_keys);
    const { columns, rows } = await call(info, queryRecords, { table: name, timeZone: EXPORT_TIME_ZONE });
    const written = insertColumns(table, columns);
    for (const row of rows) parts.push(insertStatement("postgresql", quoteTableName("postgresql", table), written, row, identityOverride(table, written)), "\n");
    for (const sequence of (await call(info, getSequenceValues, { table: name })).sequences) parts.push(sequence.sql, "\n");
    parts.push("\n\n");
  }
  return [...parts, foreignKeysSql(keys, names)].join("");
}
const importFile = (sql: string) => call(empty, importStructureSql, { file: Buffer.from(sql).toString("base64") });

suite("BUG-168 the SQL of a PostgreSQL table", () => {
  let admin: pg.Client;
  let from: pg.Client;
  let to: pg.Client;
  let version: number;
  const clientOf = ({ host, port, user, password, database }: ConnectionInfo) => new pg.Client({ host, port, user, password, database });
  const reset = (client: pg.Client) => client.query("DROP SCHEMA IF EXISTS other CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public");

  beforeAll(async () => {
    admin = clientOf(account);
    await admin.connect();
    version = Number((await admin.query("SHOW server_version_num")).rows[0].server_version_num);
    for (const { database } of [source, empty]) {
      await admin.query(`DROP DATABASE IF EXISTS ${database}`);
      await admin.query(`CREATE DATABASE ${database}`);
    }
    from = clientOf(source);
    to = clientOf(empty);
    await from.connect();
    await to.connect();
  });
  beforeEach(async () => { await reset(from); await reset(to); });
  afterAll(async () => {
    await from.end();
    await to.end();
    for (const { database } of [source, empty]) {
      // The pool of the connector keeps its connections for a while.
      await admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1", [database]);
      await admin.query(`DROP DATABASE ${database}`);
    }
    await admin.end();
  });

  /** What PostgreSQL itself stores: columns, comments, sequences with the column they belong to, and keys. */
  const stored = async (client: pg.Client) => {
    const read = async (sql: string) => (await client.query(sql)).rows;
    return {
      columns: await read(`
        SELECT a.attrelid::regclass::text AS table, a.attname, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull, to_jsonb(a) ->> 'attidentity' AS identity, to_jsonb(a) ->> 'attgenerated' AS generated,
          pg_get_expr(d.adbin, d.adrelid) AS value, pg_get_serial_sequence(a.attrelid::regclass::text, a.attname) AS sequence, col_description(a.attrelid, a.attnum) AS comment
        FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' ORDER BY 1, a.attnum`),
      sequences: version < 100000
        ? await read("SELECT sequence_name, start_value, minimum_value, maximum_value, increment, cycle_option FROM information_schema.sequences WHERE sequence_schema = 'public' ORDER BY 1")
        : await read("SELECT sequencename, data_type::text, start_value, min_value, max_value, increment_by, cycle, cache_size, last_value FROM pg_sequences WHERE schemaname = 'public' ORDER BY 1"),
      keys: await read("SELECT conrelid::regclass::text AS table, conname, pg_get_constraintdef(oid) AS rule FROM pg_constraint WHERE contype IN ('p', 'u', 'f') AND connamespace = 'public'::regnamespace ORDER BY 1, 2"),
    };
  };
  const nextRow = async (client: pg.Client, table: string) => (await client.query(`INSERT INTO ${table} DEFAULT VALUES RETURNING *`)).rows[0];

  it.each([
    ["SMALLSERIAL", 9, /"id" smallserial NOT NULL,/], ["SERIAL", 9, /"id" serial NOT NULL,/], ["BIGSERIAL", 9, /"id" bigserial NOT NULL,/],
    ["INT GENERATED ALWAYS AS IDENTITY", 10, /"id" integer NOT NULL GENERATED ALWAYS AS IDENTITY,/],
    ["BIGINT GENERATED BY DEFAULT AS IDENTITY", 10, /"id" bigint NOT NULL GENERATED BY DEFAULT AS IDENTITY,/],
    ["SMALLINT GENERATED ALWAYS AS IDENTITY (START WITH 1000 INCREMENT BY 5 CACHE 10)", 10, /AS IDENTITY \(INCREMENT BY 5 START WITH 1000 CACHE 10\),/],
    ["INT GENERATED BY DEFAULT AS IDENTITY (INCREMENT BY -2 MINVALUE -100 CYCLE)", 10, /AS IDENTITY \(INCREMENT BY -2 MINVALUE -100 CYCLE\),/],
  ])("makes the same id in an empty database: %s", async (definition, since, text) => {
    if (version < since * 10_000) return;
    await from.query(`CREATE TABLE orders (id ${definition} PRIMARY KEY, note TEXT)`);
    const file = await exportFile(["orders"]);
    expect(file).toMatch(text);
    await to.query(file);
    expect(await stored(to)).toEqual(await stored(from));
    expect(await nextRow(to, "orders")).toEqual(await nextRow(from, "orders"));
  });

  it.each([
    ["INT GENERATED ALWAYS AS (price * 3) STORED", 12], ["TEXT GENERATED ALWAYS AS (lower('It''s ' || label)) STORED NOT NULL", 12],
    ["INT GENERATED ALWAYS AS (price * 3) VIRTUAL", 18],
  ])("makes the same generated column: %s", async (definition, since) => {
    if (version < since * 10_000) return;
    await from.query(`CREATE TABLE orders (total ${definition}, price INT NOT NULL DEFAULT 2, label TEXT DEFAULT 'B'); INSERT INTO orders (price) VALUES (7)`);
    await importFile(await exportFile(["orders"]));
    expect(await stored(to)).toEqual(await stored(from));
    expect((await to.query("SELECT * FROM orders")).rows).toEqual((await from.query("SELECT * FROM orders")).rows);
  });

  it("writes no default for a column that has none", async () => {
    await from.query("CREATE TABLE people (id SERIAL PRIMARY KEY, name VARCHAR(80) NOT NULL, code CHAR(3), born TIMESTAMP(3), status VARCHAR(9) DEFAULT 'new')");
    await importFile(await exportFile(["people"]));
    expect(await stored(to)).toEqual(await stored(from));
  });

  it("writes a sequence of its own when SERIAL would make another one", async () => {
    await from.query(`
      CREATE TABLE old_name (id SERIAL PRIMARY KEY, code SERIAL); ALTER TABLE old_name RENAME TO new_name; ALTER INDEX old_name_pkey RENAME TO new_name_pkey; ALTER TABLE new_name ALTER code DROP NOT NULL;
      CREATE SEQUENCE steps START 500 INCREMENT 10 MAXVALUE 900 CACHE 3 CYCLE; CREATE SEQUENCE "It's" MINVALUE -5;
      CREATE TABLE a_first (id INT DEFAULT nextval('steps') PRIMARY KEY, label TEXT DEFAULT 'INV-' || nextval('"It''s"'));
      CREATE TABLE b_second (id INT DEFAULT nextval('steps') PRIMARY KEY, back BIGSERIAL); ALTER SEQUENCE b_second_back_seq INCREMENT -1 MINVALUE -50 MAXVALUE -1 START -1 RESTART;
      INSERT INTO new_name DEFAULT VALUES; INSERT INTO a_first DEFAULT VALUES; INSERT INTO b_second DEFAULT VALUES; INSERT INTO b_second DEFAULT VALUES`);
    await importFile(await exportFile(["a_first", "b_second", "new_name"]));
    expect(await stored(to)).toEqual(await stored(from));
    for (const table of ["new_name", "a_first", "b_second"]) expect(await nextRow(to, table)).toEqual(await nextRow(from, table));
  });

  it("gives a file with rows that Import SQL runs in an empty database, after which a new row gets the next id", async () => {
    await from.query(`
      CREATE TABLE serials (id BIGSERIAL PRIMARY KEY, note TEXT); INSERT INTO serials (note) VALUES ('a'), ('b'), ('c'); DELETE FROM serials WHERE id = 3;
      CREATE TABLE behind (id SERIAL PRIMARY KEY, note TEXT); ${version < 100000 ? "" : "ALTER SEQUENCE behind_id_seq AS bigint;"} INSERT INTO behind VALUES (41, 'by hand'), (0, 'zero'), (-3, 'low'), (2147483647, 'the last one');
      CREATE TABLE none (id SERIAL PRIMARY KEY); CREATE TABLE emptied (id SERIAL PRIMARY KEY); INSERT INTO emptied DEFAULT VALUES; DELETE FROM emptied;
      CREATE TABLE identities (id INT ${version < 100000 ? "DEFAULT 0" : "GENERATED ALWAYS AS IDENTITY"}, note TEXT); INSERT INTO identities (note) VALUES ('x'), ('y')`);
    const names = ["serials", "behind", "none", "emptied", "identities"];
    const file = await exportFile(names);
    await importFile(file);
    for (const name of names) expect((await to.query(`SELECT * FROM ${name} ORDER BY id`)).rows).toEqual((await from.query(`SELECT * FROM ${name} ORDER BY id`)).rows);
    expect(await nextRow(to, "serials")).toEqual({ id: "4", note: null });
    expect(await nextRow(to, "behind")).toEqual({ id: 42, note: null });
    expect(await nextRow(to, "none")).toEqual({ id: 1 });
    expect(await nextRow(to, "emptied")).toEqual({ id: 2 });
    expect(await nextRow(to, "identities")).toEqual({ id: version < 100000 ? 0 : 3, note: null });
    // psql runs the same file.
    await reset(to);
    await to.query(file);
    expect(await nextRow(to, "serials")).toEqual({ id: "4", note: null });
  });

  it("gives a file that runs when a sequence has counted past the last id that its column can hold", async () => {
    await from.query(`CREATE TABLE up (id SERIAL, note TEXT); ${version < 100000 ? "" : "ALTER SEQUENCE up_id_seq AS bigint;"} INSERT INTO up VALUES (2147483647); SELECT setval('up_id_seq', 2147483650)`);
    const file = await exportFile(["up"]);
    expect(file).toContain("2147483647, true)");
    await importFile(file);
    await expect(nextRow(to, "up")).rejects.toThrow(/maximum value|out of range/);
  });

  it("keeps the id of a clone and of a renamed identity table", async () => {
    await from.query("CREATE TABLE people (id SERIAL PRIMARY KEY); INSERT INTO people DEFAULT VALUES; CREATE TABLE people_copy (LIKE people INCLUDING ALL); INSERT INTO people_copy DEFAULT VALUES");
    if (version >= 100000) await from.query("CREATE TABLE before (id INT GENERATED ALWAYS AS IDENTITY); INSERT INTO before DEFAULT VALUES; ALTER TABLE before RENAME TO renamed");
    await importFile(await exportFile(["people", "people_copy", ...(version < 100000 ? [] : ["renamed"])]));
    expect(await stored(to)).toEqual(await stored(from));
    expect(await nextRow(to, "people")).toEqual({ id: 3 });
  });

  it("gives a partition with an identity column the next id of its own", async () => {
    if (version < 170000) return;
    await from.query(`CREATE TABLE logs (id INT GENERATED ALWAYS AS IDENTITY (INCREMENT BY 5), year INT) PARTITION BY LIST (year); CREATE TABLE logs_26 PARTITION OF logs FOR VALUES IN (26);
      INSERT INTO logs (year) VALUES (26), (26)`);
    await importFile(await exportFile(["logs", "logs_26"]));
    expect(await nextRow(to, "logs_26")).toEqual({ id: 11, year: null });
    expect(await nextRow(to, "logs")).toEqual({ id: 11, year: null });

    const long = `logs_${"x".repeat(58)}`;
    await from.query(`CREATE TABLE ${long} PARTITION OF logs FOR VALUES IN (27); INSERT INTO logs (year) VALUES (27)`);
    await importFile(await exportFile([long]));
    expect(await nextRow(to, long)).toEqual({ id: 16, year: null });
  });

  it("gives the same file to a login that can only read the tables", async () => {
    await from.query(`
      CREATE TABLE users (id SERIAL PRIMARY KEY); CREATE TABLE orders (id SERIAL PRIMARY KEY, user_id INT CONSTRAINT orders_user REFERENCES users (id)); ALTER SEQUENCE orders_id_seq INCREMENT 5;
      INSERT INTO users DEFAULT VALUES; INSERT INTO orders (user_id) VALUES (1), (1)`);
    const file = await exportFile(["orders"]);
    await admin.query("DROP ROLE IF EXISTS integration_table_sql_reader; CREATE ROLE integration_table_sql_reader LOGIN PASSWORD 'erdbpro_test'");
    try {
      await from.query("GRANT USAGE ON SCHEMA public TO integration_table_sql_reader; GRANT SELECT ON orders TO integration_table_sql_reader");
      const read = await exportFile(["orders"], { ...source, user: "integration_table_sql_reader" });
      // PostgreSQL 9.6 does not show the options of the sequence to this login, so it looks like a normal one.
      if (version < 100000) expect(read).toContain("setval('\"public\".\"orders_id_seq\"', 6, true)");
      else expect(read).toBe(file);
    } finally {
      await from.query("DROP OWNED BY integration_table_sql_reader");
      await admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'integration_table_sql_reader'");
      await admin.query("DROP ROLE integration_table_sql_reader");
    }
  });

  it("keeps the comments of columns, and does not remove them when the column is saved", async () => {
    await from.query(`CREATE TABLE notes (id INT PRIMARY KEY, "Full name" TEXT, plain TEXT); COMMENT ON TABLE notes IS 'all notes';
      COMMENT ON COLUMN notes.id IS 'it''s the C:\\id'; COMMENT ON COLUMN notes."Full name" IS 'first; last'`);
    await importFile(await exportFile(["notes"]));
    expect(await stored(to)).toEqual(await stored(from));

    const shown = (await schemaOf(source))[0].columns.map(column => column.comment ?? "");
    expect(shown).toEqual(["it's the C:\\id", "first; last", ""]);
    const before = await stored(from);
    await call(source, updateStructure, { table: "notes", columnName: "id", column: { name: "id", type: "integer", comment: shown[0] } });
    expect(await stored(from)).toEqual(before);
  });

  it("keeps foreign keys between tables in any order, and only mentions the ones to a table that is not in the file", async () => {
    await from.query(`
      CREATE TABLE a_orders (id INT PRIMARY KEY, user_id INT, parent INT CONSTRAINT orders_parent REFERENCES a_orders (id));
      CREATE TABLE z_users (id INT PRIMARY KEY, last_order INT CONSTRAINT users_last REFERENCES a_orders (id) DEFERRABLE INITIALLY DEFERRED);
      ALTER TABLE a_orders ADD CONSTRAINT orders_user FOREIGN KEY (user_id) REFERENCES z_users (id) ON UPDATE SET NULL ON DELETE CASCADE;
      CREATE TABLE pairs (a INT, b INT, PRIMARY KEY (a, b)); CREATE TABLE uses (x INT, y INT, CONSTRAINT "the pair" FOREIGN KEY (y, x) REFERENCES pairs (b, a) MATCH FULL);
      BEGIN; INSERT INTO z_users VALUES (1, 2); INSERT INTO a_orders VALUES (2, 1, NULL), (1, 1, 2); COMMIT; INSERT INTO pairs VALUES (1, 2); INSERT INTO uses VALUES (1, 2)`);
    await importFile(await exportFile(["a_orders", "uses", "pairs", "z_users"]));
    expect(await stored(to)).toEqual(await stored(from));

    await reset(to);
    const file = await exportFile(["a_orders"]);
    await importFile(file);
    expect((await stored(to)).keys.map(key => key.conname)).toEqual(["a_orders_pkey", "orders_parent"]);
    expect(file).toContain('\n-- ALTER TABLE "public"."a_orders" ADD CONSTRAINT "orders_user" FOREIGN KEY (user_id) REFERENCES public.z_users(id) ON UPDATE SET NULL ON DELETE CASCADE;\n');
  });

  it("keeps tables of the same name in two schemas apart", async () => {
    await from.query(`CREATE SCHEMA other; CREATE TABLE users (id SERIAL PRIMARY KEY); CREATE TABLE other.users (id SERIAL PRIMARY KEY, boss INT CONSTRAINT users_boss REFERENCES public.users (id));
      INSERT INTO users DEFAULT VALUES; INSERT INTO other.users VALUES (7, 1)`);
    await to.query("CREATE SCHEMA other");
    await importFile(await exportFile(["other.users", "users"]));
    expect(await nextRow(to, "users")).toEqual({ id: 2 });
    expect(await nextRow(to, "other.users")).toEqual({ id: 8, boss: null });
    await expect(to.query("INSERT INTO other.users (boss) VALUES (99)")).rejects.toThrow("users_boss");
  });
});
