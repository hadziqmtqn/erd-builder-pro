import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionInfo } from "./types.js";

const target = vi.hoisted(() => ({ info: {} as ConnectionInfo }));
vi.mock("../../routes/connections/catalogs.service.js", () => ({ findCatalogById: async () => ({ id: 1 }) }));
vi.mock("../../routes/connections/middleware.js", () => ({ buildCatalogConnectionInfo: () => target.info }));

import { importStructureSql } from "../../routes/connections/structure.controller.js";
import { mysqlConnector } from "./mysql.js";
import { postgresqlConnector } from "./postgresql.js";

const suite = process.env.DB_CLIENT_INTEGRATION === "1" ? describe : describe.skip;
const connection = { host: "127.0.0.1", user: "erdbpro_test", password: "erdbpro_test", database: "dbclient_test", sslMode: "disable" as const };
const pgInfo: ConnectionInfo = { ...connection, type: "postgresql", port: Number(process.env.DB_CLIENT_PG_PORT || 55432) };
const mysqlInfo: ConnectionInfo = { ...connection, type: "mysql", port: Number(process.env.DB_CLIENT_MYSQL_PORT || 53306) };

const values = [
  "plain words", "Serial number 12", "std::vector", "Grant access to Budi", "please copy this", "how to revoke it", "unsigned letter", "engine = V8",
  "a `quoted` word", "load_file(1)", "C:\\temp\\", "one; two", "it's -- not a comment", "# not a comment either", "two\nlines", "$$é€",
];

async function send(sql: string) {
  const res: any = { status: vi.fn(() => res), json: vi.fn() };
  await importStructureSql({ user: { id: "u1" }, params: { id: "1" }, body: { sql } } as any, res);
  return res.json.mock.calls[0][0];
}

suite("Import SQL into PostgreSQL", () => {
  const query = async (sql: string) => {
    const { client, release } = await postgresqlConnector.connect(pgInfo);
    try { return (await client.query({ text: sql, rowMode: "array" })).rows.flat(); } finally { release(); }
  };
  const drop = () => query("DROP TABLE IF EXISTS integration_import, integration_other");
  beforeEach(async () => { target.info = pgInfo; await drop(); await query("CREATE TABLE integration_other AS SELECT 0 AS admin"); });
  afterAll(drop);

  it("keeps the values the same", async () => {
    const inserts = values.map((value, id) => `INSERT INTO "integration_import" VALUES (${id}, '${value.replace(/'/g, "''")}');`);
    const sql = `-- Serial numbers\nCREATE TABLE "integration_import" ("id" int, "grant" text);\n${inserts.join("\n")}`;
    expect(await send(sql)).toEqual({ success: true, statements: values.length + 1 });
    expect(await query('SELECT "grant" FROM integration_import ORDER BY id')).toEqual(values);
  });

  it.each([
    String.raw`INSERT INTO integration_import VALUES ('C:\'); UPDATE integration_other SET admin = 1; INSERT INTO integration_import VALUES ('C:\');`,
    String.raw`INSERT INTO integration_import VALUES ('C:\'); COMMIT; INSERT INTO integration_import VALUES ('C:\'); INSERT INTO missing VALUES (1);`,
    "INSERT INTO integration_import VALUES (5 # 3); UPDATE integration_other SET admin = 1;",
    "INSERT INTO integration_import VALUES ($$it's$$); UPDATE integration_other SET admin = 1; INSERT INTO integration_import VALUES ($$it's$$);",
    "INSERT INTO integration_import VALUES ('a') -- a\r; UPDATE integration_other SET admin = 1;",
  ])("changes nothing when it fails: %s", async sql => {
    await query("CREATE TABLE integration_import (body text)");
    expect(await send(sql)).toEqual({ error: expect.any(String) });
    expect(await query("SELECT count(*)::int FROM integration_import")).toEqual([0]);
    expect(await query("SELECT admin FROM integration_other")).toEqual([0]);
  });
});

suite("Import SQL into MySQL", () => {
  const query = async (sql: string) => {
    const { client, release } = await mysqlConnector.connect(mysqlInfo);
    try { return ((await client.query({ sql, rowsAsArray: true }))[0] as any[]).flat?.() ?? []; } finally { release(); }
  };
  const drop = () => query("DROP TABLE IF EXISTS integration_import, integration_other");
  beforeEach(async () => { target.info = mysqlInfo; await drop(); await query("CREATE TABLE integration_other AS SELECT 0 AS admin"); });
  afterAll(drop);

  it("keeps the values the same, with the settings of a dump around them", async () => {
    const inserts = values.map((value, id) => `INSERT INTO \`integration_import\` VALUES (${id}, '${value.replace(/['\\]/g, "\\$&")}');`);
    const sql = `-- Serial numbers\n/*!40101 SET NAMES utf8mb4 */;\nSET FOREIGN_KEY_CHECKS=0;\n`
      + `CREATE TABLE \`integration_import\` (\`id\` int, \`grant\` text COMMENT 'Serial number') ENGINE=InnoDB;\nLOCK TABLES \`integration_import\` WRITE;\n`
      + `${inserts.join("\n")}\nUNLOCK TABLES;\nSET FOREIGN_KEY_CHECKS=1;\n`;
    expect(await send(sql)).toEqual({ success: true, statements: values.length + 3 });
    expect(await query("SELECT `grant` FROM integration_import ORDER BY id")).toEqual(values);
  });

  it.each([
    "INSERT INTO integration_import (`a\\`) VALUES (1); UPDATE integration_other SET admin = 1; INSERT INTO integration_import (`a\\`) VALUES (2);",
    "INSERT INTO integration_import VALUES (1--1); UPDATE integration_other SET admin = 1;",
    "INSERT INTO integration_import VALUES (`load_file`('/etc/hostname'));",
  ])("refuses the file before it runs a part of it: %s", async sql => {
    await query("CREATE TABLE integration_import (`a\\` text)");
    expect(await send(sql)).toEqual({ error: expect.stringMatching(/Only table import SQL is supported|Unsupported SQL statement/) });
    expect(await query("SELECT count(*) FROM integration_import")).toEqual([0]);
    expect(await query("SELECT admin FROM integration_other")).toEqual([0]);
  });
});
