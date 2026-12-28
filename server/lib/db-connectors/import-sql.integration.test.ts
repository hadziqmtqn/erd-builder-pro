import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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

/** Imports a file. A string is sent as UTF-8. */
async function send(sql: string | Buffer) {
  const res: any = { status: vi.fn(() => res), json: vi.fn() };
  await importStructureSql({ user: { id: "u1" }, params: { id: "1" }, body: { file: Buffer.from(sql).toString("base64") } } as any, res);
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

  it("BUG-206 keeps bytea values, and refuses a file that is not UTF-8 before it changes anything", async () => {
    expect(await send(String.raw`CREATE TABLE integration_import (body bytea, note text); INSERT INTO integration_import VALUES ('\xe6ff41', 'é漢');`)).toEqual({ success: true, statements: 2 });
    expect(await send(Buffer.from("DROP TABLE integration_import; CREATE TABLE integration_import AS SELECT 'caf\xe9' AS note;", "latin1"))).toEqual({ error: expect.stringContaining("not UTF-8") });
    expect(await query("SELECT encode(body, 'hex') || note FROM integration_import")).toEqual(["e6ff41é漢"]);
  });

  it("accepts START TRANSACTION", async () => {
    expect(await send("START TRANSACTION; CREATE TABLE integration_import (id int); INSERT INTO integration_import VALUES (1); COMMIT;")).toEqual({ success: true, statements: 2 });
    expect(await query("SELECT id FROM integration_import")).toEqual([1]);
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

suite("BUG-206 the bytes of a MySQL file", () => {
  const query = async (sql: string) => {
    const { client, release } = await mysqlConnector.connect(mysqlInfo);
    try { return ((await client.query({ sql, rowsAsArray: true }))[0] as any[]).flat?.() ?? []; } finally { release(); }
  };
  const drop = () => query("DROP TABLE IF EXISTS integration_import, `integration_é漢`");
  beforeEach(async () => { target.info = mysqlInfo; await drop(); });
  afterAll(drop);

  const all = String.fromCharCode(...Array.from({ length: 256 }, (_, i) => i));
  // Bytes that look like the start of a longer character stand in front of quotes and backslashes.
  const tricky = "\xe6'\xf0\\\xc3\"\xa0;--\xa0\xe9`,(";
  const escape = (value: string) => value.replace(/['"\\]/g, "\\$&").replace(/\0/g, "\\0").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\x1a/g, "\\Z");
  const hex = (value: string) => Buffer.from(value, "latin1").toString("hex").toUpperCase();
  const point = `\0\0\0\0\x01\x01\0\0\0${Buffer.from(new Float64Array([1.5, -2.25]).buffer).toString("latin1")}`;
  const utf8 = (text: string) => Buffer.from(text).toString("latin1");
  const table = `CREATE TABLE \`integration_import\` (\`id\` int, \`${utf8("naïve")}\` varchar(20), \`body\` blob, \`fixed\` binary(4), \`var\` varbinary(40), \`place\` point, \`bits\` bit(12)) DEFAULT CHARSET=utf8mb4`;
  /** `mark` is what the program writes before a binary value: mysqldump of MySQL `_binary `, that of MariaDB nothing. */
  const dump = (charset: string, mark: string, name: string, mode = "NO_AUTO_VALUE_ON_ZERO") => Buffer.from(`/*!50503 SET NAMES ${charset} */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='${mode}' */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
${table};
/*!40101 SET character_set_client = @saved_cs_client */;
INSERT INTO \`integration_import\` VALUES (1,'${name}',${[all, "\x89PNG", tricky, point, "\x0b\xc3"].map(value => `${mark}'${escape(value)}'`).join(",")});
/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
`, "latin1");
  const stored = "SELECT HEX(`naïve`), HEX(body), HEX(fixed), HEX(var), ST_AsText(place), HEX(bits) FROM integration_import";

  it.each([
    ["utf8mb4", "_binary ", utf8("é漢"), "é漢"],
    ["utf8mb4", "", utf8("é漢"), "é漢"],
    ["binary", "_binary ", "a", "a"],
    ["latin1", "_binary ", "caf\xe9 \x80", "café €"],
    ["latin1", "", "\xc3\xa9", "Ã©"],
  ])("are the same in the database: %s, %s", async (charset, mark, name, text) => {
    for (const mode of ["NO_AUTO_VALUE_ON_ZERO", "STRICT_ALL_TABLES"]) {
      await drop();
      expect(await send(dump(charset, mark, name, mode))).toEqual({ success: true, statements: 4 });
      expect(await query(stored)).toEqual([Buffer.from(text).toString("hex").toUpperCase(), hex(all), hex("\x89PNG"), hex(tricky), "POINT(1.5 -2.25)", "BC3"]);
    }
  });

  it("leaves the table alone when a value cannot be read", async () => {
    await query("CREATE TABLE integration_import AS SELECT 7 AS id");
    const file = Buffer.concat([Buffer.from("DROP TABLE IF EXISTS `integration_import`;\n"), dump("utf8mb4", "", "caf\xe9")]);
    expect(await send(file)).toEqual({ error: expect.stringContaining("would change your data") });
    expect(await query("SELECT id FROM integration_import")).toEqual([7]);
  });

  it("drops the tables of an import that fails, and gives no setting to the next request", async () => {
    const file = `CREATE TABLE \`${utf8("integration_é漢")}\` (\`body\` blob); INSERT INTO \`${utf8("integration_é漢")}\` VALUES ('\xff'); INSERT INTO missing VALUES (1);`;
    expect(await send(Buffer.from(file, "latin1"))).toEqual({ error: expect.stringContaining("missing") });
    expect(await query("SHOW TABLES LIKE 'integration_é漢'")).toEqual([]);
    expect(await query("SELECT @@character_set_client, @@foreign_key_checks, 'é漢'")).toEqual(["utf8mb4", 1, "é漢"]);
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

  describe("BUG-198 the settings of the file", () => {
    const table = "`integration_import` (`id` int NOT NULL AUTO_INCREMENT, `seen` timestamp NULL, `name` varchar(50), PRIMARY KEY (`id`)) ENGINE=InnoDB";
    const mode = "ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION";
    const settings = "SELECT @@sql_mode, @@time_zone, @@foreign_key_checks, @@unique_checks, @@autocommit, @@sql_notes, @@character_set_client, @@collation_connection, @OLD_SQL_MODE";
    const rows = "SELECT id, UNIX_TIMESTAMP(seen), name FROM integration_import ORDER BY id";
    // 20:00 in +05:45. mysqldump writes +00:00, but a test server can be in that time zone itself.
    const moment = Date.UTC(2026, 11, 27, 14, 15) / 1000;
    const mysqldump = `/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!50503 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+05:45' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;
DROP TABLE IF EXISTS \`integration_import\`;
CREATE TABLE ${table};
LOCK TABLES \`integration_import\` WRITE;
/*!40000 ALTER TABLE \`integration_import\` DISABLE KEYS */;
INSERT INTO \`integration_import\` VALUES (0,'2026-12-27 20:00:00','it\\'s'),(5,NULL,'é');
/*!40000 ALTER TABLE \`integration_import\` ENABLE KEYS */;
UNLOCK TABLES;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;
/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;
`;
    const phpMyAdmin = `SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
SET AUTOCOMMIT = 0;
START TRANSACTION;
SET time_zone = "+05:45";
/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET NAMES utf8mb4 */;
CREATE TABLE ${table};
INSERT INTO \`integration_import\` (\`id\`, \`seen\`, \`name\`) VALUES
(0, '2026-12-27 20:00:00', 'it\\'s'),
(5, NULL, 'é');
COMMIT;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
`;
    const workbench = `SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0;
SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0;
SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='${mode}';
CREATE TABLE IF NOT EXISTS ${table};
START TRANSACTION;
INSERT INTO \`integration_import\` (\`name\`) VALUES ('it\\'s');
COMMIT;
SET SQL_MODE=@OLD_SQL_MODE;
SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS;
SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS;
`;
    let before: unknown[];
    beforeAll(async () => { before = await query(settings); });

    it.each([
      ["mysqldump", mysqldump, [0, moment, "it's", 5, null, "é"]],
      ["phpMyAdmin", phpMyAdmin, [0, moment, "it's", 5, null, "é"]],
      ["MySQL Workbench", workbench, [1, null, "it's"]],
    ])("gives the rows that MySQL gives for a file of %s, and ends with the import", async (_tool, sql, expected) => {
      expect(await send(sql)).toEqual({ success: true, statements: expect.any(Number) });
      expect(await query(rows)).toEqual(expected);
      expect(await query(settings)).toEqual(before);
    });

    it.each([
      ["fails", "INSERT INTO missing VALUES (1);"],
      ["is refused", "SET wait_timeout=1;"],
    ])("ends with an import that %s", async (_how, last) => {
      const own = "SET NAMES latin1; SET sql_mode='ANSI_QUOTES,ALLOW_INVALID_DATES', time_zone='-05:00', foreign_key_checks=0; SET unique_checks=0, autocommit=0; SET @OLD_SQL_MODE='';";
      expect(await send(`${own} CREATE TABLE integration_import (id int); ${last}`)).toEqual({ error: expect.any(String) });
      expect(await query("SHOW TABLES LIKE 'integration_import'")).toEqual([]);
      expect(await query(settings)).toEqual(before);
    });

    // Until BUG-206 the letters were taken as UTF-8, which changes those of a latin1 dump whose text looks like UTF-8.
    it("does not guess the letters of a UTF-8 file that names another character set", async () => {
      const file = (charset: string) => `/*!40101 SET NAMES ${charset} */; SET NAMES ${charset}; CREATE TABLE integration_import (name varchar(50)) CHARSET=utf8mb4; INSERT INTO integration_import VALUES ('é Привет');`;
      expect(await send(file("latin1"))).toEqual({ error: expect.stringContaining("write utf8mb4 instead of latin1") });
      expect(await query("SHOW TABLES LIKE 'integration_import'")).toEqual([]);
      expect(await send(file("utf8mb4"))).toEqual({ success: true, statements: 2 });
      expect(await query("SELECT name FROM integration_import")).toEqual(["é Привет"]);
    });
  });

  describe("BUG-197 the default of a column that holds a large value", () => {
    const create = (column: string) => `CREATE TABLE \`integration_import\` (\`id\` int, ${column}, \`b\` int)`;
    const shown = async () => (await query("SHOW CREATE TABLE integration_import"))[1] as string;

    it.each([
      "meta json DEFAULT (json_array())",
      "meta json DEFAULT ('{}')",
      "meta json DEFAULT (json_object('a', 1))",
      "meta text DEFAULT ('abc')",
      "meta text DEFAULT (uuid())",
      "meta point DEFAULT (POINT(0, 0))",
      "meta varchar(40) DEFAULT (uuid())",
      "meta json NOT NULL DEFAULT (json_object('a', json_array(1, (2 + 3)), 'b', concat('x', 'y'))) COMMENT 'default (a, b)'",
      "meta longtext DEFAULT (concat('a) , b text DEFAULT (', \"it's\", 'c\\'d'))",
      "meta mediumblob DEFAULT /* one, (two */ (concat('a' /* ) , */, 'b')) /* DEFAULT 'x' */",
      "meta text DEFAULT(uuid()) CHECK (length(meta) > 1)",
      "meta point NOT NULL SRID 4326 DEFAULT (st_geomfromtext('POINT(1 2)', 4326))",
    ])("is the one that MySQL gives, also when its own SQL is imported again: %s", async column => {
      await query(create(column));
      const expected = await shown();
      expect(expected).toContain("DEFAULT (");
      for (const sql of [create(column), expected]) {
        await query("DROP TABLE integration_import");
        expect(await send(`${sql};`)).toEqual({ success: true, statements: 1 });
        expect(await shown()).toBe(expected);
      }
    });

    it.each(["meta text DEFAULT 'abc'", "meta json DEFAULT '{}'", "meta text CHECK (length(meta) > 1) DEFAULT 'a, b)'"])("is left out when MySQL refuses it: %s", async column => {
      await expect(query(create(column))).rejects.toThrow("can't have a default value");
      expect(await send(create(column))).toEqual({ success: true, statements: 1 });
      expect(await query("SELECT column_default FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'integration_import' AND column_name = 'meta'")).toEqual([null]);
    });
  });
});
