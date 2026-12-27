import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import mysql from "mysql2/promise";
import pg from "pg";

const state = vi.hoisted(() => ({ info: {} as any }));
const name = "erdbpro_test";
const server = { host: "127.0.0.1", user: name, password: name, database: "dbclient_test" };
vi.mock("../lib/prisma.js", () => ({ prisma: {
  user: { findMany: async () => [{ id: "u1", email: "admin@local.dev" }] },
  dbCatalog: { findFirst: async () => ({ id: 1 }) },
} }));
vi.mock("../routes/connections/middleware.js", () => ({ buildCatalogConnectionInfo: () => state.info }));
const { registerTools } = await import("./tools.js");

/** Runs the tool as an agent does and gives the text of its answer. */
async function ask(sql: string): Promise<string> {
  const tools: Record<string, (input: object) => Promise<any>> = {};
  registerTools({ registerTool: (tool: string, _config: object, run: any) => { tools[tool] = run; } } as any);
  return (await tools.db_query_read_only({ catalog_id: 1, sql, max_rows: 100 })).content[0].text;
}

/** Type, value in SQL, and the value in the answer. */
type Case = [string, string, unknown];
const table = (cases: Case[]) => `CREATE TABLE mcp_values (${cases.map(([type], i) => `c${i} ${type}`).join(", ")})`;
const insert = (cases: Case[]) => `INSERT INTO mcp_values VALUES (${cases.map(([, value]) => value).join(", ")})`;

async function expectStored(cases: Case[]) {
  const [row] = JSON.parse(await ask("SELECT * FROM mcp_values")).rows;
  expect(cases.map(([type, value], i) => [type, value, row[`c${i}`]])).toEqual(cases);
}

const suite = process.env.DB_CLIENT_INTEGRATION === "1" ? describe : describe.skip;
const timeZone = process.env.TZ;
beforeAll(() => { process.env.TZ = "Asia/Jakarta"; });
afterAll(() => { if (timeZone === undefined) delete process.env.TZ; else process.env.TZ = timeZone; });

suite("BUG-195 values of a MySQL query for an agent", () => {
  let admin: mysql.Connection;
  beforeAll(async () => {
    const port = Number(process.env.DB_CLIENT_MYSQL_PORT || 53306);
    state.info = { type: "mysql", ...server, port, sslMode: "disable" };
    admin = await mysql.createConnection({ ...server, port, multipleStatements: true });
    await admin.query("SET sql_mode = 'ALLOW_INVALID_DATES', time_zone = @@global.time_zone; DROP TABLE IF EXISTS mcp_values");
  });
  afterAll(async () => { await admin?.query("DROP TABLE IF EXISTS mcp_values"); await admin?.end(); });

  it("are the ones in the database", async () => {
    const cases: Case[] = [
      ["DATE", "'2026-12-27'", "2026-12-27"], ["DATE", "'0000-00-00'", "0000-00-00"], ["DATE", "NULL", null],
      ["DATETIME", "'2026-12-27 07:00:00'", "2026-12-27 07:00:00"], ["DATETIME(6)", "'2026-12-27 07:00:00.123456'", "2026-12-27 07:00:00.123456"],
      ["TIMESTAMP(6) NULL", "'2026-12-27 07:00:00.123456'", "2026-12-27 07:00:00.123456"], ["TIME(3)", "'-12:30:15.125'", "-12:30:15.125"], ["YEAR", "2026", 2026],
      ["BIGINT UNSIGNED", "18446744073709551615", "18446744073709551615"], ["BIGINT", "42", 42], ["DECIMAL(30,10)", "12345678901234567890.0123456789", "12345678901234567890.0123456789"],
      ["DOUBLE", "0.1", 0.1], ["TINYINT(1)", "1", 1], ["BIT(12)", "b'101010101010'", "0x0aaa"], ["BINARY(4)", "x'00FF10AB'", "0x00ff10ab"], ["BLOB", "x'00FF275C'", "0x00ff275c"],
      ["JSON", `'{"a": [1, null]}'`, { a: [1, null] }], ["JSON", `'"text"'`, "text"], ["JSON", "NULL", null],
      ["POINT", "ST_GeomFromText('POINT(1.5 2.5)')", "POINT(1.5 2.5)"], ["ENUM('x','it''s')", "'it''s'", "it's"], ["TEXT", "'C:\\\\new\\r\\n\"✓\" 🎉'", 'C:\\new\r\n"✓" 🎉'],
    ];
    await admin.query(`${table(cases)}; ${insert(cases)}`);
    await expectStored(cases);
  });

  it("keep every digit of a number in a JSON column", async () => {
    expect(await ask(`SELECT CAST('{"id": 12345678901234567890, "n": 1.0}' AS JSON) AS v`)).toMatch(/"v": \{(?=.*"id": 12345678901234567890)(?=.*"n": 1\.0).*\}/);
  });
});

suite("BUG-195 values of a PostgreSQL query for an agent", () => {
  let admin: pg.Client;
  beforeAll(async () => {
    const port = Number(process.env.DB_CLIENT_PG_PORT || 55432);
    state.info = { type: "postgresql", ...server, port, sslMode: "disable" };
    admin = new pg.Client({ ...server, port });
    await admin.connect();
    await admin.query("DROP TABLE IF EXISTS mcp_values");
  });
  afterAll(async () => { await admin?.query("DROP TABLE IF EXISTS mcp_values"); await admin?.end(); });

  it("are the ones in the database", async () => {
    const cases: Case[] = [
      ["date", "'2026-12-27'", "2026-12-27"], ["date", "'infinity'", "infinity"], ["date", "'0044-03-15 BC'", "0044-03-15 BC"], ["date", "NULL", null],
      ["timestamp", "'2026-12-27 07:00:00.123456'", "2026-12-27 07:00:00.123456"], ["time", "'07:00:00.123456'", "07:00:00.123456"], ["interval", "'1 year 2 days 03:04:05.678'", "1 year 2 days 03:04:05.678"],
      ["bigint", "9223372036854775807", "9223372036854775807"], ["integer", "42", 42], ["numeric(30,10)", "12345678901234567890.0123456789", "12345678901234567890.0123456789"],
      ["double precision", "0.1", 0.1], ["double precision", "'NaN'", "NaN"], ["real", "'-Infinity'", "-Infinity"], ["boolean", "true", true], ["bytea", "'\\x00ff275c'", "\\x00ff275c"],
      ["jsonb", `'{"a": [1, null]}'`, { a: [1, null] }], ["json", `'"text"'`, "text"], ["jsonb", "'null'", null],
      ["text[]", "ARRAY['a','b,c',NULL]", ["a", "b,c", null]], ["integer[]", "'{{1,2},{3,4}}'", [[1, 2], [3, 4]]], ["date[]", "ARRAY['2026-02-03'::date]", ["2026-02-03"]], ["bytea[]", "ARRAY['\\x00ff'::bytea]", ["\\x00ff"]],
      ["bigint[]", "ARRAY[9223372036854775807]", ["9223372036854775807"]], ["numeric[]", "ARRAY[12345678901234567890.0123456789]", ["12345678901234567890.0123456789"]], ["jsonb[]", `ARRAY['{"a": 1}'::jsonb]`, [{ a: 1 }]],
      ["point", "'(1.5,2.5)'", "(1.5,2.5)"], ["uuid", "'7f000001-0000-4000-8000-000000000001'", "7f000001-0000-4000-8000-000000000001"], ["text", "E'C:\\\\new\\r\\n\"✓\" 🎉'", 'C:\\new\r\n"✓" 🎉'],
    ];
    await admin.query(`${table(cases)}; ${insert(cases)}`);
    await expectStored(cases);
  });

  it("name the same moment for a timestamptz", async () => {
    const [{ v }] = JSON.parse(await ask("SELECT '2026-12-27 07:00:00.123456+07'::timestamptz AS v")).rows;
    expect((await admin.query("SELECT $1::timestamptz = '2026-12-27 07:00:00.123456+07' AS same", [v])).rows).toEqual([{ same: true }]);
  });

  it("keep every digit of a number in JSON, also inside an array", async () => {
    const text = await ask(`SELECT '{"id": 12345678901234567890}'::jsonb AS one, ARRAY['{"id": 12345678901234567890}'::jsonb] AS many`);
    expect(text).toContain('"one": {"id": 12345678901234567890}');
    expect(text).toContain('"many": [{"id": 12345678901234567890}]');
  });
});
