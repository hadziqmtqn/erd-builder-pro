import { readFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionInfo } from "./types.js";

const target = vi.hoisted(() => ({ info: {} as ConnectionInfo }));
vi.mock("../../routes/connections/catalogs.service.js", () => ({ findCatalogById: async () => ({ id: 1 }) }));
vi.mock("../../routes/connections/middleware.js", () => ({ buildCatalogConnectionInfo: () => target.info }));

import { importStructureSql } from "../../routes/connections/structure.controller.js";
import { postgresqlConnector } from "./postgresql.js";

const suite = process.env.DB_CLIENT_INTEGRATION === "1" ? describe : describe.skip;
target.info = {
  type: "postgresql", host: "127.0.0.1", port: Number(process.env.DB_CLIENT_PG_PORT || 55432),
  user: "erdbpro_test", password: "erdbpro_test", database: "dbclient_test", sslMode: "disable",
};
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}.sql`, import.meta.url), "utf8");

async function send(sql: string) {
  const res: any = { status: vi.fn(() => res), json: vi.fn() };
  await importStructureSql({ user: { id: "u1" }, params: { id: "1" }, body: { file: Buffer.from(sql).toString("base64") } } as any, res);
  return res.json.mock.calls[0][0];
}

async function query(sql: string): Promise<any[]> {
  const { client, release } = await postgresqlConnector.connect(target.info);
  try { return (await client.query({ text: sql, rowMode: "array" })).rows?.flat() ?? []; } finally { release(); }
}

/** Runs the file as psql does: with its own settings, and without the lines that are for psql itself. */
async function psql(sql: string) {
  const { client, release } = await postgresqlConnector.connect(target.info);
  try { await client.query(sql.replace(/^\\(?:un)?restrict \w{63}$/gm, "")); } finally {
    await client.query("RESET ALL");
    release();
  }
}

const RELATIONS = "FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname ~* '^dump'";
async function drop() {
  for (const [kind, kinds] of [["TABLE", "'r', 'p'"], ["SEQUENCE", "'S'"]]) {
    const [names] = await query(`SELECT string_agg(c.oid::regclass::text, ', ') ${RELATIONS} AND c.relkind IN (${kinds})`);
    if (names) await query(`DROP ${kind} ${names} CASCADE`);
  }
}

/** Everything that the file can give the database: tables, columns, keys, indexes, comments, rows and the values of sequences. */
async function database() {
  const relations = await query(`SELECT json_agg(x ORDER BY x.relname)::text FROM (SELECT c.relname, c.relkind, c.relpersistence, c.relispartition, pg_get_expr(c.relpartbound, c.oid) AS bound,
    obj_description(c.oid, 'pg_class') AS comment, CASE WHEN c.relkind IN ('i', 'I') THEN pg_get_indexdef(c.oid) END AS index ${RELATIONS}) x`);
  const columns = await query(`SELECT json_agg(x ORDER BY x.relname, x.attnum)::text FROM (SELECT c.relname, a.attnum, a.attname, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull, a.attidentity, a.attgenerated,
    pg_get_expr(d.adbin, d.adrelid) AS value, col_description(a.attrelid, a.attnum) AS comment
    FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum WHERE c.oid IN (SELECT c.oid ${RELATIONS}) AND c.relkind IN ('r', 'p')) x`);
  const constraints = await query(`SELECT json_agg(x ORDER BY x.name, x.conname)::text FROM (SELECT conrelid::regclass::text AS name, conname, pg_get_constraintdef(oid) AS rule, obj_description(oid, 'pg_constraint') AS comment
    FROM pg_constraint WHERE conrelid IN (SELECT c.oid ${RELATIONS})) x`);
  const sequences = await query(`SELECT json_agg(x ORDER BY x.sequencename)::text FROM (SELECT s.sequencename, s.data_type::text, s.start_value, s.min_value, s.max_value, s.increment_by, s.cycle, s.cache_size,
    pg_get_serial_sequence('public.dump_customers', 'id') AS owned FROM pg_sequences s WHERE s.sequencename ~* '^dump') x`);
  const names = await query(`SELECT c.oid::regclass::text ${RELATIONS} AND c.relkind IN ('r', 'S') ORDER BY 1`);
  const rows: any[] = [];
  for (const name of names) rows.push(name, await query(`SELECT to_jsonb(x)::text FROM (SELECT * FROM ${name}) x ORDER BY 1`));
  return { relations, columns, constraints, sequences, rows };
}

/** The settings of the connection that the pool gives to the next request. */
const session = () => query("SELECT json_object_agg(name, setting ORDER BY name)::text, current_user, session_user FROM pg_settings");

suite("BUG-209 importing a file of pg_dump into PostgreSQL", () => {
  beforeEach(drop);
  afterAll(drop);

  it("gives the same tables, rows, comments and sequences as psql, and leaves no setting behind", async () => {
    await psql(fixture("pg-dump-inserts"));
    const expected = await database();
    expect(expected.rows).toHaveLength(18);
    expect(JSON.stringify(expected)).toContain("free text; GRANT ALL");
    await drop();

    const before = await session();
    expect(await send(fixture("pg-dump-inserts"))).toEqual({ success: true, statements: expect.any(Number) });
    expect(await session()).toEqual(before);
    expect(await database()).toEqual(expected);
    // The next row gets the next number.
    expect(await query(`INSERT INTO "Dump Orders" (qty) VALUES (1) RETURNING id::int, ticket::int`)).toEqual([115, 4]);
    expect(await query("INSERT INTO dump_customers (name) VALUES ('Tono') RETURNING id")).toEqual([4]);
  });

  it.each([
    ["fails", "INSERT INTO public.missing VALUES (1);"],
    ["is refused", "SET ROLE erdbpro_test;"],
    ["fails at the end, when the rules are checked", "ALTER TABLE public.dump_logs ADD FOREIGN KEY (id) REFERENCES public.dump_customers DEFERRABLE INITIALLY DEFERRED; INSERT INTO public.dump_logs VALUES (99, '2026-01-01');"],
  ])("leaves no table and no setting behind when it %s", async (_how, last) => {
    const before = await session();
    const empty = await database();
    expect(await send(`${fixture("pg-dump-inserts")}\n${last}`)).toEqual({ error: expect.any(String) });
    expect(await session()).toEqual(before);
    expect(await database()).toEqual(empty);
  });

  it("ends the session, so nothing that the file changed in it reaches the next request", async () => {
    const before = await session();
    const file = "CREATE TABLE public.dump_notes AS SELECT set_config('search_path', 'pg_catalog', false) AS a, set_config('work_mem', '1MB', false) AS b;";
    expect(await send(file)).toEqual({ success: true, statements: 1 });
    expect(await session()).toEqual(before);
  });

  it("gives a sequence that was already there its old value back when the import fails", async () => {
    await query("CREATE TABLE dump_notes (id serial, code int GENERATED ALWAYS AS IDENTITY)");
    await query("INSERT INTO dump_notes DEFAULT VALUES; INSERT INTO dump_notes DEFAULT VALUES");
    const values = () => query("SELECT a.last_value::int, a.is_called, b.last_value::int, b.is_called FROM dump_notes_id_seq a, dump_notes_code_seq b");
    const file = "SELECT pg_catalog.setval('public.dump_notes_id_seq', 1, false);\nSELECT pg_catalog.setval('public.dump_notes_code_seq', 7, true);\n";
    expect(await send(`${file}INSERT INTO public.missing VALUES (1);`)).toEqual({ error: expect.stringContaining("missing") });
    expect(await values()).toEqual([2, true, 2, true]);
    expect(await send(file)).toEqual({ success: true, statements: 2 });
    expect(await values()).toEqual([1, false, 7, true]);
  });

  it("says how to export the file again when it gives a table to a role that is not there", async () => {
    const file = `CREATE TABLE public."Dump's" (id int);\nALTER TABLE public."Dump's" OWNER TO dump_nobody;`;
    expect(await send(file)).toEqual({ error: 'role "dump_nobody" does not exist. Nothing was imported. Export the file again with pg_dump --inserts --no-owner --no-privileges.' });
    expect(await query(`SELECT to_regclass('public."Dump''s"')`)).toEqual([null]);
    expect(await send(file.replace("dump_nobody", "erdbpro_test"))).toEqual({ success: true, statements: 2 });
  });

  it("changes nothing for a file in the default format", async () => {
    await query("CREATE TABLE dump_customers AS SELECT 7 AS id");
    expect(await send(`DROP TABLE public.dump_customers;\n${fixture("pg-dump-default")}`)).toEqual({ error: expect.stringContaining("pg_dump --inserts") });
    expect(await query("SELECT id FROM dump_customers")).toEqual([7]);
  });
});
