import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const target = vi.hoisted(() => ({ type: "sqlite", path: "", sqlMode: "", sent: [] as unknown[] }));
vi.mock("./catalogs.service.js", () => ({ findCatalogById: async () => ({ id: 1 }) }));
vi.mock("./middleware.js", () => ({ buildCatalogConnectionInfo: () => ({ type: target.type, database: target.path }) }));
vi.mock("../../lib/db-connectors/registry.js", async importActual => {
  const actual = await importActual<typeof import("../../lib/db-connectors/registry.js")>();
  const send = async (sql: unknown) => { target.sent.push(sql); return [[{ sql_mode: target.sqlMode }]]; };
  const recorder = { connect: async () => ({ client: { query: send, execute: send, destroy: () => { target.sent.push("destroy"); }, end: async () => { target.sent.push("end"); } }, release: () => {} }), fetchSchema: async () => [] };
  return { ...actual, getConnector: (type: string) => type === "sqlite" ? actual.getConnector(type) : recorder };
});

import { sqliteConnector } from "../../lib/db-connectors/sqlite.js";
import { importStructureSql, validateImportSql } from "./structure.controller.js";

const TYPES = ["mysql", "postgresql", "sqlite"] as const;
const name = (type: string, text: string) => type === "mysql" ? `\`${text}\`` : `"${text}"`;
const file = (type: string, value: string) =>
  `CREATE TABLE ${name(type, "notes")} (${name(type, "id")} int, ${name(type, "body")} text);\n`
  + `INSERT INTO ${name(type, "notes")} (${name(type, "id")}, ${name(type, "body")}) VALUES (1, '${value}');\n`;
const words = [
  "plain words", "Serial number 12", "std::vector", "Grant access to Budi", "please copy this", "how to revoke it", "unsigned letter", "engine = V8",
  "auto_increment", "a `quoted` word", "pragma foreign_keys", "create extension", "set foreign_key_checks", "load_file(1)", "into outfile",
  "create function", "create procedure", "attach database",
];
const each = <T,>(items: readonly T[]) => TYPES.flatMap(type => items.map(item => [type, item] as const));

describe("words in the data of an imported file", () => {
  it.each(each(words))("accepts them in a value (%s: %s)", (type, word) => {
    const sql = file(type, word);
    expect(validateImportSql(type, sql)).toEqual(sql.trim().split("\n").map(line => line.slice(0, -1)));
  });

  it.each(each(["serial", "grant", "copy ", "unsigned", "engine = V8", "std::vector"]))("accepts them in a quoted name (%s: %s)", (type, word) => {
    expect(validateImportSql(type, `CREATE TABLE ${name(type, word)} (${name(type, word)} int);`)).toHaveLength(1);
  });

  it.each(each(words))("accepts them in a comment (%s: %s)", (type, word) => {
    expect(validateImportSql(type, `-- ${word}\nCREATE TABLE t (id int /* ${word} */); -- ${word}`)).toHaveLength(1);
  });

  it("accepts them in the COMMENT of a MySQL column and in names that only contain them", () => {
    expect(validateImportSql("mysql", "CREATE TABLE `parts` (`id` int COMMENT 'Serial number');")).toHaveLength(1);
    expect(validateImportSql("postgresql", "CREATE TABLE parts (is_unsigned boolean, search_engine text CHECK (search_engine = 'x'));")).toHaveLength(1);
    expect(validateImportSql("sqlite", "CREATE TABLE rights (id int, grant text, copy int, revoke int);")).toHaveLength(1);
  });

  it.each(["postgresql", "sqlite"] as const)("reads a backslash at the end of a value as text (%s)", type => {
    const sql = `${file(type, "C:\\temp\\")}INSERT INTO "notes" VALUES (2, 'one; two');`;
    expect(validateImportSql(type, sql)[2]).toBe(`INSERT INTO "notes" VALUES (2, 'one; two')`);
  });
});

describe("statements that Import SQL does not support", () => {
  const forbidden = [
    "GRANT ALL ON notes TO budi", "REVOKE ALL ON notes FROM budi", "COPY notes FROM '/etc/hostname'", "ATTACH DATABASE 'other.db' AS other",
    "CREATE FUNCTION f() RETURNS int RETURN 1", "CREATE PROCEDURE p() SELECT 1", "SELECT * FROM notes INTO OUTFILE '/tmp/notes'",
    "UPDATE notes SET id = 2", "DELETE FROM notes", "CREATE USER budi", "DROP DATABASE app",
  ];

  it.each(each(forbidden))("refuses the statement alone, after a table and after a value (%s: %s)", (type, statement) => {
    for (const before of ["", "CREATE TABLE notes (id int);", file(type, "it''s"), "INSERT INTO notes VALUES (1) /* ' */;", "-- it's\n"]) {
      expect(() => validateImportSql(type, `${before}${statement};`)).toThrow(/Only table import SQL is supported|Unsupported SQL statement/);
    }
  });

  it.each(each([
    "INSERT INTO notes VALUES (LOAD_FILE('/etc/hostname'))",
    "INSERT INTO notes SELECT load_file ('/etc/hostname')",
    "INSERT INTO notes VALUES (`load_file`('/etc/hostname'))",
    "INSERT INTO notes SELECT * FROM notes INTO OUTFILE '/tmp/notes'",
    "CREATE TABLE copies AS SELECT * FROM notes INTO /* a */ OUTFILE '/tmp/notes'",
  ]))("refuses files on the server inside a supported statement (%s: %s)", (type, statement) => {
    expect(() => validateImportSql(type, `${statement};`)).toThrow();
  });

  const hidden: [(typeof TYPES)[number], string, string][] = [
    ["postgresql", "a value that ends with a backslash", String.raw`INSERT INTO notes VALUES (1, 'C:\'); UPDATE users SET admin = true; INSERT INTO notes VALUES (2, 'C:\');`],
    ["sqlite", "a value that ends with a backslash", String.raw`INSERT INTO notes VALUES (1, 'C:\'); UPDATE users SET admin = 1; INSERT INTO notes VALUES (2, 'C:\');`],
    ["postgresql", "the # operator", "INSERT INTO notes VALUES (5 # 3, 'a'); UPDATE users SET admin = true;"],
    ["postgresql", "a dollar-quoted value", "INSERT INTO notes VALUES (1, $$it's$$); UPDATE users SET admin = true; INSERT INTO notes VALUES (2, $$it's$$);"],
    ["postgresql", "a comment that ends at a carriage return", "INSERT INTO notes VALUES (1, 'a') -- a\r; UPDATE users SET admin = true;"],
    ["sqlite", "a name in brackets", "INSERT INTO notes ([a']) VALUES (1); UPDATE users SET admin = 1; INSERT INTO notes ([a']) VALUES (2);"],
    ["mysql", "a name that ends with a backslash", "INSERT INTO notes (`a\\`) VALUES (1); UPDATE users SET admin = 1; INSERT INTO notes (`a\\`) VALUES (2);"],
    ["mysql", "two minus signs", "INSERT INTO notes VALUES (1--1); UPDATE users SET admin = 1;"],
  ];
  it.each(hidden)("sees the next statement on %s after %s", (type, _place, sql) => {
    expect(() => validateImportSql(type, sql)).toThrow("Only table import SQL is supported");
  });

  it("sees LOAD_FILE the way MySQL does", () => {
    const refuse = (sql: string, sqlMode?: string) => expect(() => validateImportSql("mysql", sql, sqlMode)).toThrow("Unsupported SQL statement");
    refuse("INSERT INTO notes VALUES (/*!50000 LOAD_FILE('a') */);");
    refuse("INSERT INTO notes VALUES (`load_file`/*!99999 a */('a'));");
    refuse("INSERT INTO notes VALUES (1--LOAD_FILE('a'));");
    for (const setting of ["", "SET NAMES gbk;"]) refuse(`${setting} INSERT INTO notes VALUES (/*!50000load_file*/('a'));`);
    refuse(`INSERT INTO notes VALUES ("load_file"('a'));`, "ANSI_QUOTES");
    refuse(String.raw`INSERT INTO notes VALUES ('C:\', LOAD_FILE('a'), 'C:\');`, "STRICT_TRANS_TABLES,NO_BACKSLASH_ESCAPES");
    expect(validateImportSql("mysql", String.raw`INSERT INTO notes VALUES ('it\'s load_file(1)');`)).toHaveLength(1);
  });

  it("checks the whole text when the file changes how MySQL reads it", () => {
    for (const setting of ["SET sql_mode='NO_BACKSLASH_ESCAPES'", "/*!40101 SET sql_mode=DEFAULT */"]) {
      expect(() => validateImportSql("mysql", `${setting}; INSERT INTO notes VALUES ('load_file');`)).toThrow("Unsupported SQL statement");
    }
  });

  it("refuses them in a version comment, which stands alone in a MySQL dump", () => {
    expect(() => validateImportSql("mysql", "INSERT INTO notes VALUES (1); /*!50003 CREATE FUNCTION f() RETURNS int RETURN 1 */;")).toThrow("Unsupported SQL statement");
    expect(() => validateImportSql("mysql", "CREATE /*!99999 TABLE */ USER budi;")).toThrow("Only table import SQL is supported");
  });

  it.each(TYPES)("refuses a file that goes on in a comment without an end (%s)", type => {
    expect(() => validateImportSql(type, "INSERT INTO notes VALUES (1); /* INSERT INTO notes VALUES (2);")).toThrow("Only table import SQL is supported");
  });
});

describe("a file of another database", () => {
  it("gets a clear message before any other", () => {
    const mysqlDump = "SET @OLD_SQL_MODE=@@SQL_MODE;\nCREATE TABLE `notes` (`id` int NOT NULL AUTO_INCREMENT) ENGINE=InnoDB;";
    const postgresDump = "SET statement_timeout = 0;\nCREATE TABLE notes (id serial, body text DEFAULT 'a'::text);";
    expect(() => validateImportSql("postgresql", mysqlDump)).toThrow("SQL file looks like MySQL/SQLite, not PostgreSQL");
    expect(() => validateImportSql("sqlite", mysqlDump)).toThrow("SQL file looks incompatible with SQLite");
    expect(() => validateImportSql("mysql", postgresDump)).toThrow("SQL file looks like PostgreSQL/SQLite, not MySQL");
    expect(() => validateImportSql("sqlite", postgresDump)).toThrow("SQL file looks incompatible with SQLite");
    expect(() => validateImportSql("mysql", "PRAGMA foreign_keys = ON; CREATE TABLE notes (id int);")).toThrow("not MySQL");
    expect(() => validateImportSql("sqlite", "SET FOREIGN_KEY_CHECKS=0;\nINSERT INTO `notes` VALUES (1);")).toThrow("SQL file looks incompatible with SQLite");
  });
});

describe("BUG-197 the default of a MySQL column that holds a large value", () => {
  const table = (column: string) => `CREATE TABLE nt (id int, ${column}, b int DEFAULT 5)`;
  const imported = (column: string, sqlMode?: string) => validateImportSql("mysql", `${table(column)};`, sqlMode);

  it.each([
    "meta json DEFAULT (json_array())",
    "meta json DEFAULT ('{}')",
    "meta json DEFAULT (json_object('a', 1))",
    "meta text DEFAULT ('abc')",
    "meta text DEFAULT (uuid())",
    "meta point DEFAULT (POINT(0, 0))",
    "meta varchar(40) DEFAULT (uuid())",
    "meta json NOT NULL DEFAULT (json_object('a', json_array(1, (2 + 3)), 'b', concat('x', 'y'))) COMMENT 'default (a, b)'",
    "meta text DEFAULT (concat('a) , b text DEFAULT (', \"it's\", 'c\\'d'))",
    "meta text DEFAULT(uuid())",
    "meta text DEFAULT /* one, (two */ (concat('a' /* ) , */, 'b')) /* DEFAULT 'x' */",
    "meta text -- DEFAULT 'x'\n DEFAULT -- it's )\n (uuid())",
    "meta blob DEFAULT (cast('a' as json))",
    "`meta` point /*!80003 SRID 0 */ DEFAULT (st_geomfromtext(_utf8mb4'POINT(0 0)'))",
    "meta text CHECK (meta <> 'DEFAULT 1')",
    "meta text CHECK (default(b) = 5)",
    "meta json GENERATED ALWAYS AS (json_object('a', id)) VIRTUAL",
  ])("keeps an expression: %s", column => {
    expect(imported(column)).toEqual([table(column)]);
  });

  it.each([
    ["meta text DEFAULT 'abc'", "meta text"],
    ["meta json DEFAULT '{\"a\": [1, 2]}' COMMENT 'x'", "meta json COMMENT 'x'"],
    ["meta text(100) DEFAULT 'abc'", "meta text(100)"],
    ["meta text CHECK (length(meta) > 1) DEFAULT 'abc' NOT NULL", "meta text CHECK (length(meta) > 1) NOT NULL"],
    ["meta text DEFAULT _utf8mb4 'a' 'b)'", "meta text"],
    ["meta text DEFAULT CURRENT_TIMESTAMP(6)", "meta text"],
    ["meta text DEFAULT concat('a', upper('b'))", "meta text"],
    ["meta text -- it's\n DEFAULT 'abc'", "meta text -- it's\n"],
    ["meta text /*!80000 DEFAULT 'abc' */", "meta text /*!80000 */"],
    ["meta text DEFAULT 'abc', more json DEFAULT (json_array(1, 2)), last blob DEFAULT 'x'", "meta text, more json DEFAULT (json_array(1, 2)), last blob"],
  ])("leaves out a default that MySQL refuses: %s", (column, expected) => {
    expect(imported(column)).toEqual([table(expected)]);
  });

  it("follows the SQL mode of the connection", () => {
    expect(imported(`"a, b" text DEFAULT 'x', "c" text DEFAULT (concat('a', 'b'))`, "ANSI_QUOTES")).toEqual([table(`"a, b" text, "c" text DEFAULT (concat('a', 'b'))`)]);
    const path = String.raw`meta text DEFAULT (concat('C:\', ') , b'))`;
    expect(imported(`${path}, c text DEFAULT 'C:\\'`, "NO_BACKSLASH_ESCAPES")).toEqual([table(`${path}, c text`)]);
  });

  it("leaves the columns of a table alone that has the name of a type", () => {
    const sql = "CREATE TABLE point (x int DEFAULT 0, y int DEFAULT 0)";
    expect(validateImportSql("mysql", sql)).toEqual([sql]);
  });
});

describe("importing the file", () => {
  const dir = fs.mkdtempSync(join(tmpdir(), "erd-import-"));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  beforeEach(() => { target.type = "sqlite"; target.sqlMode = ""; target.sent = []; });

  const send = async (sql: string) => {
    const res: any = { status: vi.fn(() => res), json: vi.fn() };
    await importStructureSql({ user: { id: "u1" }, params: { id: "1" }, body: { file: Buffer.from(sql).toString("base64"), confirmation: "IMPORT" } } as any, res);
    return res.json.mock.calls[0][0];
  };
  const sqliteFile = async (...statements: string[]) => {
    const db = new (await initSqlJs()).Database();
    for (const sql of statements) db.run(sql);
    target.path = join(dir, `${fs.readdirSync(dir).length}.db`);
    fs.writeFileSync(target.path, db.export());
    db.close();
  };
  const rows = async (sql: string) => {
    const db = new (await initSqlJs()).Database(fs.readFileSync(target.path));
    const [result] = db.exec(sql);
    db.close();
    return result?.values.flat() ?? [];
  };

  it("keeps the values the same in SQLite", async () => {
    await sqliteFile("CREATE TABLE users (admin int)");
    const values = [...words, "C:\\temp\\", "one; two", "it's -- not a comment", "# not a comment either", "two\nlines"];
    const inserts = values.map(value => `INSERT INTO "notes" VALUES ('${value.replace(/'/g, "''")}');`);
    expect(await send(`CREATE TABLE "notes" ("body" text);\n${inserts.join("\n")}`)).toEqual({ success: true, statements: values.length + 1 });
    expect(await rows("SELECT body FROM notes ORDER BY rowid")).toEqual(values);
  });

  it("runs a statement with a comment at its end in SQLite", async () => {
    await sqliteFile("CREATE TABLE notes (body text)");
    expect(await send("INSERT INTO notes VALUES ('é') -- one; two\n;\nINSERT INTO notes VALUES ('b') /* c */ ;\nINSERT INTO notes VALUES ('d') -- e")).toEqual({ success: true, statements: 3 });
    expect(await rows("SELECT body FROM notes")).toEqual(["é", "b", "d"]);
  });

  it("runs only the statements it has checked in SQLite", async () => {
    await sqliteFile("CREATE TABLE users (admin int)", "INSERT INTO users VALUES (0)", "CREATE TABLE notes (body text)");
    for (const sql of [
      String.raw`INSERT INTO notes VALUES ('C:\'); UPDATE users SET admin = 1; INSERT INTO notes VALUES ('C:\');`,
      // SQLite reads @a(') as the name of a variable, so the UPDATE is not part of a value.
      "INSERT INTO notes VALUES (@a(')); UPDATE users SET admin = 1; --'",
    ]) {
      expect(await send(sql)).toEqual({ error: expect.stringMatching(/Only table import SQL is supported|Unsupported SQL statement/) });
    }
    expect(await rows("SELECT admin FROM users")).toEqual([0]);
  });

  describe("BUG-196 an import into SQLite that fails", () => {
    const SHOP = ["CREATE TABLE customers (id integer primary key, name text)", "INSERT INTO customers VALUES (1, 'Budi'), (2, 'Sari')"];
    const REPLACE = "DROP TABLE customers;\nCREATE TABLE customers (id integer primary key, name text, email text);\n";
    const NAMES = "SELECT name FROM customers ORDER BY id";
    const TABLES = "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name";
    /** What the DB Client shows, which is read through the connector and not from the file. */
    const shown = async (sql: string) => {
      const { client, release } = await sqliteConnector.connect({ type: "sqlite", database: target.path });
      try { return client.exec(sql)[0]?.values.flat() ?? []; } finally { release(); }
    };
    afterEach(() => { vi.restoreAllMocks(); });

    it("leaves no table behind, so the corrected file can be imported", async () => {
      await sqliteFile(...SHOP);
      const half = "CREATE TABLE half (id int);\nINSERT INTO half VALUES (1);\n";
      expect(await send(`${half}INSERT INTO missing VALUES (1);`)).toEqual({ error: expect.stringContaining("no such table") });
      expect(await shown(TABLES)).toEqual(["customers"]);
      expect(await send(half)).toEqual({ success: true, statements: 2 });
      expect(await shown("SELECT id FROM half")).toEqual([1]);
      expect(await rows("SELECT id FROM half")).toEqual([1]);
    });

    it("keeps the rows of a table that the file dropped, also after another import", async () => {
      await sqliteFile(...SHOP);
      expect(await send(`${REPLACE}INSERT INTO customers VALUES (1, 'Budi');`)).toEqual({ error: expect.stringContaining("3 columns") });
      expect(await shown(NAMES)).toEqual(["Budi", "Sari"]);
      expect(await send("CREATE TABLE other (id int);")).toEqual({ success: true, statements: 1 });
      expect(await shown(NAMES)).toEqual(["Budi", "Sari"]);
      expect(await rows(NAMES)).toEqual(["Budi", "Sari"]);
    });

    it.each([["cannot be opened", 0], ["is full halfway", 0.5]])("keeps the old content when the disk %s", async (_name, part) => {
      await sqliteFile(...SHOP);
      const before = fs.readFileSync(target.path);
      const write = fs.writeFileSync;
      vi.spyOn(fs, "writeFileSync").mockImplementationOnce((path, data: any, options) => {
        if (part) write(path, data.subarray(0, data.length * part), options);
        throw new Error("ENOSPC: no space left on device");
      });
      expect(await send(`${REPLACE}CREATE TABLE big (body text);\nINSERT INTO big VALUES ('${"x".repeat(50_000)}');`)).toEqual({ error: expect.stringContaining("ENOSPC") });
      expect(fs.readFileSync(target.path).equals(before)).toBe(true);
      expect(await shown(NAMES)).toEqual(["Budi", "Sari"]);
      expect(await send("CREATE TABLE other (id int);")).toEqual({ success: true, statements: 1 });
      expect(await rows(NAMES)).toEqual(["Budi", "Sari"]);
    });

    it("does not disturb a request that is reading the database", async () => {
      await sqliteFile(...SHOP);
      const reader = await sqliteConnector.connect({ type: "sqlite", database: target.path });
      const read = () => reader.client.exec(NAMES)[0].values.flat();
      await send(`${REPLACE}INSERT INTO customers VALUES (1, 'Budi');`);
      expect(read()).toEqual(["Budi", "Sari"]);
      await send("INSERT INTO customers VALUES (3, 'Tono');");
      expect(read()).toEqual(["Budi", "Sari"]);
      reader.release();
      expect(await shown(NAMES)).toEqual(["Budi", "Sari", "Tono"]);
    });
  });

  it("shows the imported rows when the size and time of the SQLite file stay the same", async () => {
    await sqliteFile("CREATE TABLE notes (body text)");
    const { atime, mtime } = fs.statSync(target.path);
    fs.utimesSync(target.path, atime, mtime);
    const connect = () => sqliteConnector.connect({ type: "sqlite", database: target.path });
    (await connect()).release();
    const { size } = fs.statSync(target.path);
    await send("INSERT INTO notes VALUES ('a');");
    fs.utimesSync(target.path, atime, mtime);
    expect(fs.statSync(target.path).size).toBe(size);
    const { client, release } = await connect();
    expect(client.exec("SELECT body FROM notes")[0]?.values).toEqual([["a"]]);
    release();
  });

  it("keeps the rows of both SQLite files that are imported at the same time", async () => {
    await sqliteFile("CREATE TABLE notes (body text)");
    await Promise.all([send("INSERT INTO notes VALUES ('a');"), send("INSERT INTO notes VALUES ('b');")]);
    expect((await rows("SELECT body FROM notes")).sort()).toEqual(["a", "b"]);
  });

  it("sends PostgreSQL one statement at a time, in a way that cannot hold a second one", async () => {
    target.type = "postgresql";
    await send("CREATE TABLE notes (id int); INSERT INTO notes VALUES (1);");
    expect(target.sent).toEqual([
      "BEGIN",
      "SET LOCAL standard_conforming_strings = on",
      { text: "CREATE TABLE notes (id int)", queryMode: "extended" },
      { text: "INSERT INTO notes VALUES (1)", queryMode: "extended" },
      "COMMIT",
      "end",
    ]);
  });

  it("reads the file by the SQL mode of the MySQL connection", async () => {
    target.type = "mysql";
    target.sqlMode = "NO_BACKSLASH_ESCAPES";
    expect(await send(String.raw`INSERT INTO notes VALUES ('C:\'); UPDATE users SET admin = 1; INSERT INTO notes VALUES ('C:\');`))
      .toEqual({ error: "Only table import SQL is supported" });
    expect(await send(String.raw`INSERT INTO notes VALUES ('C:\'); INSERT INTO notes VALUES ('Serial; C:\');`)).toEqual({ success: true, statements: 2 });
    expect(target.sent).toContain(String.raw`INSERT INTO notes VALUES ('Serial; C:\')`);
    expect(target.sent).toContain("SET character_set_client = utf8mb4, character_set_connection = utf8mb4");
    expect(target.sent.at(-1)).toBe("destroy");
  });
});
