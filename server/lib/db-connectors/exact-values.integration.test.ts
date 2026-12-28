import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import mysql from "mysql2/promise";
import pg from "pg";
import { EXPORT_TIME_ZONE, insertColumns, insertFrame, insertStatement, quoteName } from "../../../src/lib/db-row-export.js";
import { getConnector, invalidateSchemaCache } from "./registry.js";
import type { ConnectionInfo } from "./types.js";

const state = vi.hoisted(() => ({ info: {} as any }));
vi.mock("../../routes/connections/catalogs.service.js", () => ({ findCatalogById: async () => ({ id: 1 }) }));
vi.mock("../../routes/connections/middleware.js", () => ({ buildCatalogConnectionInfo: () => state.info }));

const { deleteRecord, queryRecords, updateRecord } = await import("../../routes/connections/records.controller.js");
const { importStructureSql } = await import("../../routes/connections/structure.controller.js");

const suite = process.env.DB_CLIENT_INTEGRATION === "1" ? describe : describe.skip;
const account = { host: "127.0.0.1", user: "erdbpro_test", password: "erdbpro_test", database: "dbclient_test" };
const mysqlInfo: ConnectionInfo = { type: "mysql", ...account, port: Number(process.env.DB_CLIENT_MYSQL_PORT || 53306), sslMode: "disable" };
const pgInfo: ConnectionInfo = { type: "postgresql", ...account, port: Number(process.env.DB_CLIENT_PG_PORT || 55432), sslMode: "disable" };

/** Calls a controller and gives the body as the browser reads it, after JSON. */
async function call(controller: typeof queryRecords, body: object) {
  let answer: any;
  const res: any = { statusCode: 200, status(code: number) { this.statusCode = code; return this; }, json(value: unknown) { answer = JSON.parse(JSON.stringify(value)); } };
  await controller({ user: { id: "u1" }, params: { id: "1" }, body } as any, res);
  if (res.statusCode !== 200) throw new Error(answer.error);
  return answer;
}

/** Exports the rows of values_source as the dialog does, and imports that file in values_copy with Import SQL. */
async function exportAndImport(info: ConnectionInfo) {
  invalidateSchemaCache(info);
  const { client, release } = await getConnector(info.type).connect(info);
  const schema = await getConnector(info.type).fetchSchema(client, info).finally(release);
  const table = schema.find(item => item.table_name === "values_source")!;
  const { columns, rows } = await call(queryRecords, { table: "values_source", timeZone: EXPORT_TIME_ZONE });
  const frame = insertFrame(info.type, EXPORT_TIME_ZONE);
  const lines = rows.map((row: any) => insertStatement(info.type, quoteName(info.type, "values_copy"), insertColumns(table, columns), row));
  await call(importStructureSql, { file: Buffer.from(`${frame.start}${lines.join("\n")}\n${frame.end}`).toString("base64") });
  return rows[0];
}

const timeZone = process.env.TZ;
beforeAll(() => { process.env.TZ = "Asia/Jakarta"; });
afterAll(() => { if (timeZone === undefined) delete process.env.TZ; else process.env.TZ = timeZone; });

suite("BUG-193 exact values on MySQL", () => {
  let admin: mysql.Connection;
  beforeAll(async () => {
    state.info = mysqlInfo;
    admin = await mysql.createConnection({ ...account, port: mysqlInfo.port, multipleStatements: true });
    // A session that is not in UTC, and takes the values that a strict one refuses.
    await admin.query("SET time_zone = '+09:00', sql_mode = 'ALLOW_INVALID_DATES'");
  });
  afterAll(async () => { await admin?.query("DROP TABLE IF EXISTS values_source, values_copy"); await admin?.end(); });

  const create = async (type: string, value: string) => {
    await admin.query(`DROP TABLE IF EXISTS values_source, values_copy; CREATE TABLE values_source (id INT PRIMARY KEY, v ${type}); CREATE TABLE values_copy LIKE values_source`);
    await admin.query(`INSERT INTO values_source (id, v) VALUES (1, ${value})`);
  };
  // HEX of the stored value, so that no driver changes it on the way. HEX does not take a geometry.
  const stored = async (table: string) => (await admin.query<any[]>(`SELECT id, HEX(CAST(v AS BINARY)) AS bytes, CAST(v AS CHAR) AS text FROM ${table}`))[0][0];

  it.each([
    ["DATE", "'2026-12-27'"], ["DATE", "'0000-00-00'"], ["DATE", "'2026-02-31'"], ["DATE", "NULL"],
    ["DATETIME", "'2026-12-27 07:00:00'"], ["DATETIME", "'0000-00-00 00:00:00'"], ["DATETIME(6)", "'2026-12-27 07:00:00.123456'"], ["DATETIME(3)", "'2026-12-27 07:00:00.050'"],
    ["TIMESTAMP NULL", "'2026-12-27 07:00:00'"], ["TIMESTAMP(6) NULL", "'2026-12-27 07:00:00.000001'"],
    ["TIME(3)", "'-12:30:15.250'"], ["TIME", "'838:59:59'"], ["YEAR", "2026"],
    ["BIGINT UNSIGNED", "18446744073709551615"], ["BIGINT", "-9223372036854775808"], ["DECIMAL(30,10)", "12345678901234567890.0123456789"],
    ["FLOAT", "1.1"], ["DOUBLE", "0.1"], ["DOUBLE", "1.7976931348623157e308"], ["DOUBLE", "'-0'"], ["TINYINT(1)", "1"],
    ["BIT(1)", "b'1'"], ["BIT(12)", "b'101010101010'"], ["BINARY(4)", "x'00FF10'"], ["VARBINARY(9)", "x''"], ["BLOB", "x'00FF275C'"],
    ["JSON", `'{"a":1}'`], ["JSON", `'{"id":12345678901234567890,"n":1.0}'`], ["JSON", `'"it\\'s \\\\"C:\\\\\\\\new\\\\""'`], ["JSON", "'null'"], ["JSON", "NULL"], ["JSON", "'[1,2]'"],
    ["SET('a','b')", "'a,b'"], ["ENUM('x','it''s')", "'it''s'"], ["VARCHAR(50)", "'C:\\\\new'"], ["VARCHAR(50)", "'it\\'s \\\\'"], ["TEXT", "'line\\r\\nnext\\0end ✓ 🎉'"],
  ])("%s %s", async (type, value) => {
    await create(type, value);
    await exportAndImport(mysqlInfo);
    expect(await stored("values_copy")).toEqual(await stored("values_source"));
  });

  it.each([
    ["POINT", "ST_GeomFromText('POINT(1.5 2.5)')", "POINT(1.5 2.5)"],
    ["POINT SRID 4326", "ST_GeomFromText('POINT(1.5 2.5)', 4326)", "SRID=4326;POINT(2.5 1.5)"],
    ["POLYGON", "ST_GeomFromText('POLYGON((0 0,1 0,1 1,0 0))')", "POLYGON((0 0,1 0,1 1,0 0))"],
    ["MULTIPOINT", "ST_GeomFromText('MULTIPOINT((1 2),(3 4))')", "MULTIPOINT((1 2),(3 4))"],
    ["GEOMETRYCOLLECTION", "ST_GeomFromText('GEOMETRYCOLLECTION(POINT(1 2),LINESTRING(0 0,1 1))')", "GEOMETRYCOLLECTION(POINT(1 2),LINESTRING(0 0,1 1))"],
  ])("%s, shown as text", async (type, value, text) => {
    await create(type, value);
    const row = await exportAndImport(mysqlInfo);
    expect(row.v.text).toBe(text);
    const same = "SELECT ST_AsBinary(a.v) = ST_AsBinary(b.v) AND ST_SRID(a.v) = ST_SRID(b.v) AS same FROM values_source a JOIN values_copy b USING (id)";
    expect((await admin.query<any[]>(same))[0]).toEqual([{ same: 1 }]);
  });

  it("leaves a generated column out, keeps the id 0 and gives the session its own settings back", async () => {
    const table = "(id INT PRIMARY KEY AUTO_INCREMENT, v INT, twice INT GENERATED ALWAYS AS (v * 2) STORED)";
    await admin.query(`DROP TABLE IF EXISTS values_source, values_copy; CREATE TABLE values_source ${table}; CREATE TABLE values_copy ${table};
      INSERT INTO values_source (id, v) VALUES (5, 4); UPDATE values_source SET id = 0`);
    const settings = async () => {
      const { client, release } = await getConnector("mysql").connect(mysqlInfo);
      try { return (await client.query("SELECT @@session.time_zone AS zone, @@session.sql_mode AS mode"))[0]; } finally { release(); }
    };
    const before = await settings();
    await exportAndImport(mysqlInfo);
    expect((await admin.query("SELECT * FROM values_copy"))[0]).toEqual([{ id: 0, v: 4, twice: 8 }]);
    expect(await settings()).toEqual(before);
  });

  it("finds a row by a date and by bytes, and saves what the user sees", async () => {
    await admin.query(`DROP TABLE IF EXISTS values_source; CREATE TABLE values_source (day DATE, code BINARY(4), seen DATETIME(6), options JSON, file BLOB, PRIMARY KEY (day, code));
      INSERT INTO values_source VALUES ('2026-12-27', x'00FF80C3', '2026-12-27 07:00:00.123456', '{"a": 1}', NULL), ('2026-12-26', x'00FF80C3', NULL, NULL, NULL)`);
    invalidateSchemaCache(mysqlInfo);
    const { rows } = await call(queryRecords, { table: "values_source", sort: { column: "day", direction: "desc" } });
    expect(rows[0]).toEqual({ day: "2026-12-27", code: { hex: "00ff80c3" }, seen: "2026-12-27 07:00:00.123456", options: { json: '{"a": 1}' }, file: null });
    const key = ({ day, code }: any) => ({ day, code });
    await call(updateRecord, { table: "values_source", key: key(rows[0]), values: { seen: "2026-12-27 07:00:30.123456", options: '{"id": 12345678901234567890}', file: { hex: "00ff275c" } } });
    await call(deleteRecord, { table: "values_source", keys: [key(rows[1])] });
    expect((await admin.query("SELECT CAST(day AS CHAR) AS day, CAST(seen AS CHAR) AS seen, CAST(options AS CHAR) AS options, HEX(file) AS file FROM values_source"))[0])
      .toEqual([{ day: "2026-12-27", seen: "2026-12-27 07:00:30.123456", options: '{"id": 12345678901234567890}', file: "00FF275C" }]);
  });
});

suite("BUG-193 exact values on PostgreSQL", () => {
  let admin: pg.Client;
  beforeAll(async () => {
    state.info = pgInfo;
    admin = new pg.Client({ ...account, port: pgInfo.port });
    await admin.connect();
    // A server can write dates in a form that another one reads as another day.
    await admin.query("ALTER ROLE erdbpro_test SET datestyle = 'SQL, DMY'; ALTER ROLE erdbpro_test SET intervalstyle = 'sql_standard'");
  });
  afterAll(async () => { await admin?.query("DROP TABLE IF EXISTS values_source, values_copy; ALTER ROLE erdbpro_test RESET datestyle; ALTER ROLE erdbpro_test RESET intervalstyle"); await admin?.end(); });

  const stored = async (table: string) => (await admin.query(`SELECT id, v::text FROM ${table}`)).rows;

  it.each([
    ["date", "'2026-12-27'"], ["date", "'2026-02-03'"], ["date", "'infinity'"], ["date", "'0044-03-15 BC'"],
    ["timestamp", "'2026-02-03 07:00:00'"], ["timestamp", "'2026-12-27 07:00:00.123456'"], ["timestamptz", "'2026-12-27 07:00:00.123456+07'"], ["timestamptz", "'-infinity'"],
    ["time", "'07:00:00.123456'"], ["timetz", "'07:00:00+07'"], ["interval", "'1 year 2 days 03:04:05.678'"], ["interval", "'-1 day +02:03:00'"],
    ["bigint", "9223372036854775807"], ["numeric(30,10)", "12345678901234567890.0123456789"], ["numeric", "'NaN'"],
    ["real", "1.1"], ["real", "'-Infinity'"], ["double precision", "0.1"], ["double precision", "1e300"], ["double precision", "'-0'"], ["double precision", "'NaN'"], ["double precision", "'Infinity'"],
    ["boolean", "true"], ["boolean", "false"], ["boolean", "NULL"], ["bytea", "'\\x00ff275c'"], ["bytea", "'\\x'"],
    ["jsonb", `'{"a":1}'`], ["jsonb", `'{"id":12345678901234567890,"n":1.0}'`], ["json", `'"text"'`], ["jsonb", "'null'"], ["json", `'{"b": 1,  "a": 2}'`],
    ["text[]", `ARRAY['a','b,c','it''s "x" \\',NULL,'','NULL']`], ["integer[]", "'[0:1]={1,2}'"], ["integer[]", "'{{1,2},{3,4}}'"], ["text[]", "'{}'"],
    ["timestamp[]", "ARRAY['2026-02-03 07:00:00'::timestamp]"], ["uuid[]", "ARRAY['7f000001-0000-4000-8000-000000000001'::uuid]"], ["jsonb[]", `ARRAY['{"a":1}'::jsonb]`], ["bytea[]", "ARRAY['\\x00ff'::bytea]"],
    ["point", "'(1.5,2.5)'"], ["circle", "'<(1,2),3>'"], ["polygon", "'((0,0),(1,0),(1,1))'"], ["inet", "'10.0.0.1/8'"], ["varbit(8)", "B'101'"], ["int4range", "'[1,5)'"], ["tsvector", "'fat:2 rat:3'"], ["money", "1234.5"],
    ["text", "E'C:\\\\new\\r\\n it''s ✓ 🎉'"],
  ])("%s %s", async (type, value) => {
    await admin.query(`DROP TABLE IF EXISTS values_source, values_copy; CREATE TABLE values_source (id int PRIMARY KEY, v ${type}); CREATE TABLE values_copy (LIKE values_source)`);
    await admin.query(`INSERT INTO values_source VALUES (1, ${value})`);
    await exportAndImport(pgInfo);
    expect(await stored("values_copy")).toEqual(await stored("values_source"));
  });

  it("gives the items of an array for a JSON export", async () => {
    await admin.query(`DROP TABLE IF EXISTS values_source, values_copy; CREATE TABLE values_source (id int PRIMARY KEY, a text[], b int[], c boolean[], d jsonb[], e bigint[], f date[]);
      INSERT INTO values_source VALUES (1, ARRAY['a','b,c',NULL], '{{1,2},{3,4}}', '{t,f}', ARRAY['{"a":[1]}'::jsonb], '{9223372036854775807}', ARRAY['2026-02-03'::date])`);
    invalidateSchemaCache(pgInfo);
    const { rows: [row] } = await call(queryRecords, { table: "values_source" });
    expect([row.a, row.b, row.c, row.d, row.e, row.f].map(cell => cell.items)).toEqual([["a", "b,c", null], [[1, 2], [3, 4]], [true, false], [{ json: '{"a": [1]}' }], ["9223372036854775807"], ["2026-02-03"]]);
  });

  it("leaves a generated column out and keeps the identity", async () => {
    const table = "(id int GENERATED BY DEFAULT AS IDENTITY, v int, twice int GENERATED ALWAYS AS (v * 2) STORED)";
    await admin.query(`DROP TABLE IF EXISTS values_source, values_copy; CREATE TABLE values_source ${table}; CREATE TABLE values_copy ${table}; INSERT INTO values_source (id, v) VALUES (7, 4)`);
    await exportAndImport(pgInfo);
    expect((await admin.query("SELECT * FROM values_copy")).rows).toEqual([{ id: 7, v: 4, twice: 8 }]);
  });

  it.each([
    ["jsonb", `'{"b": 1, "a": [2]}'`], ["text[]", "ARRAY['a','b,c']"], ["timestamptz", "'2026-02-03 07:00:00.123456+07'"], ["bytea", "'\\x00ff'"], ["bigint", "9223372036854775807"],
  ])("finds and deletes a row by a key of type %s", async (type, value) => {
    await admin.query(`DROP TABLE IF EXISTS values_source; CREATE TABLE values_source (k ${type} PRIMARY KEY, note text); INSERT INTO values_source VALUES (${value}, 'old')`);
    invalidateSchemaCache(pgInfo);
    const { rows: [{ k }] } = await call(queryRecords, { table: "values_source" });
    await call(updateRecord, { table: "values_source", key: { k }, values: { note: "new" } });
    expect((await admin.query("SELECT note FROM values_source")).rows).toEqual([{ note: "new" }]);
    await call(deleteRecord, { table: "values_source", keys: [{ k }] });
    expect((await admin.query("SELECT note FROM values_source")).rows).toEqual([]);
  });

  it("finds a row by a date, and saves what the user sees", async () => {
    await admin.query(`DROP TABLE IF EXISTS values_source; CREATE TABLE values_source (day date PRIMARY KEY, seen timestamptz, options jsonb, tags text[]);
      INSERT INTO values_source VALUES ('2026-02-03', '2026-02-03 07:00:00.123456+07', '[1]', ARRAY['a']), ('2026-02-04', NULL, NULL, NULL)`);
    invalidateSchemaCache(pgInfo);
    const { rows } = await call(queryRecords, { table: "values_source" });
    expect(rows[0].day).toBe("2026-02-03");
    await call(updateRecord, { table: "values_source", key: { day: rows[0].day }, values: { seen: rows[0].seen.replace(":00.123456", ":30.123456"), options: "[1, 12345678901234567890]", tags: '{a,"b,c"}' } });
    await call(deleteRecord, { table: "values_source", keys: [{ day: rows[1].day }] });
    const saved = await admin.query("SELECT day = '2026-02-03' AS day, seen = '2026-02-03 07:00:30.123456+07' AS seen, options::text AS options, tags = ARRAY['a','b,c'] AS tags FROM values_source");
    expect(saved.rows).toEqual([{ day: true, seen: true, options: "[1, 12345678901234567890]", tags: true }]);
  });
});
