import { describe, expect, it } from "vitest";
import { readSql, type SqlDialect } from "./sql-reader.js";

const texts = (type: SqlDialect, sql: string, sqlMode?: string) =>
  readSql(type, sql, sqlMode).statements.map(statement => statement.text);
const DIALECTS: SqlDialect[] = ["mysql", "postgresql", "sqlite"];

describe("readSql in every database", () => {
  it.each(DIALECTS)("hides text values, quoted names and comments from the code (%s)", type => {
    const sql = `CREATE TABLE "grant" (id int); -- copy this\nINSERT INTO "grant" VALUES ('Serial number 12') /* revoke */;`;
    const { code, statements, uncertain } = readSql(type, sql);
    expect(uncertain).toBe(false);
    expect(code).not.toMatch(/grant|copy|serial|revoke/i);
    expect(code).toHaveLength(sql.length);
    expect(statements.map(statement => statement.text)).toEqual([
      `CREATE TABLE "grant" (id int)`,
      `INSERT INTO "grant" VALUES ('Serial number 12') /* revoke */`,
    ]);
    for (const statement of statements) expect(statement.code).toHaveLength(statement.text.length);
  });

  it.each(DIALECTS)("keeps words outside quotes in the code (%s)", type => {
    const { code } = readSql(type, "INSERT INTO t VALUES (LOAD_FILE('/etc/hostname')); GRANT ALL ON t TO budi;");
    expect(code).toContain("LOAD_FILE('~~~~~~~~~~~~~')");
    expect(code).toContain("GRANT ALL ON t TO budi");
  });

  it.each(DIALECTS)("drops the comments before a statement and statements without code (%s)", type => {
    expect(texts(type, "\uFEFF-- dump\n/* a; b */\n ;; CREATE TABLE t (id int) ;\n-- end")).toEqual(["CREATE TABLE t (id int)"]);
    expect(texts(type, " \n-- only a comment")).toEqual([]);
  });

  it.each(DIALECTS)("does not drop the rest of a file after a comment that is never closed (%s)", type => {
    expect(texts(type, "SELECT 1; /* a; SELECT 2")).toEqual(["SELECT 1", "/* a; SELECT 2"]);
  });

  it.each(DIALECTS)("reads doubled quotes as part of the value or name (%s)", type => {
    expect(texts(type, `INSERT INTO "a"";b" VALUES ('it''s; one'); SELECT 2`)).toEqual([
      `INSERT INTO "a"";b" VALUES ('it''s; one')`, "SELECT 2",
    ]);
  });

  it.each(DIALECTS)("says so when a quote or comment is never closed, or the file has a NUL character (%s)", type => {
    for (const sql of ["SELECT 'a; GRANT", 'SELECT "a; GRANT', "SELECT 1 /* a; GRANT", "SELECT 1; \0 GRANT"]) {
      expect(readSql(type, sql).uncertain).toBe(true);
    }
  });
});

describe("readSql for PostgreSQL", () => {
  const read = (sql: string) => texts("postgresql", sql);

  it("does not read a backslash as an escape", () => {
    expect(read(String.raw`INSERT INTO t VALUES ('C:\temp\'); UPDATE t SET a = 1; INSERT INTO t VALUES ('a; b')`)).toEqual([
      String.raw`INSERT INTO t VALUES ('C:\temp\')`, "UPDATE t SET a = 1", "INSERT INTO t VALUES ('a; b')",
    ]);
  });

  it("reads escapes in E'' values, also in the part on the next line", () => {
    expect(read(String.raw`SELECT E'it\'s; one'; SELECT 2`)).toHaveLength(2);
    expect(read("SELECT E'a' -- more\n  'b\\'; c'; SELECT 2")).toHaveLength(2);
    expect(read("SELECT 'a'\n'b\\'; SELECT 2")).toHaveLength(2);
    // Only a separate E starts such a value: here it is the end of a name.
    expect(read(String.raw`SELECT date'\'; SELECT 2`)).toHaveLength(2);
  });

  it("reads dollar quotes, but not inside a name", () => {
    expect(read("SELECT $$it's; one$$; SELECT $a$ $$; $b$ $a$; SELECT 3")).toEqual([
      "SELECT $$it's; one$$", "SELECT $a$ $$; $b$ $a$", "SELECT 3",
    ]);
    expect(read("SELECT a$$; SELECT b$$")).toHaveLength(2);
    expect(read("SELECT $1; SELECT $1")).toHaveLength(2);
    expect(readSql("postgresql", "SELECT $$ grant $$").code).not.toContain("grant");
    expect(readSql("postgresql", "SELECT $a$ never closed; $$").uncertain).toBe(true);
  });

  it("reads # as an operator and nested comments as one comment", () => {
    expect(read("SELECT 5 # 3; UPDATE t SET a = 1")).toHaveLength(2);
    expect(read("SELECT 1 /* a /* b; */ c; */; SELECT 2")).toHaveLength(2);
  });

  it("ends a -- comment at a carriage return", () => {
    expect(read("SELECT 1 -- a\r; SELECT 2")).toHaveLength(2);
  });

  it("keeps the backticks of a MySQL file in the code", () => {
    expect(readSql("postgresql", "CREATE TABLE `users` (`id` int)").code).toContain("`users`");
  });
});

describe("readSql for SQLite", () => {
  const read = (sql: string) => texts("sqlite", sql);

  it("does not read a backslash as an escape", () => {
    expect(read(String.raw`INSERT INTO t VALUES ('C:\'); UPDATE t SET a = 1`)).toHaveLength(2);
  });

  it("reads names in brackets", () => {
    expect(read("INSERT INTO t ([a']) VALUES (1); UPDATE t SET a = 1; SELECT ']'")).toHaveLength(3);
    expect(read("CREATE TABLE t ([a;b] int)")).toHaveLength(1);
  });

  it("ends a block comment at the first end mark", () => {
    expect(read("SELECT 1 /* a /* b */; SELECT 2")).toHaveLength(2);
  });

  it("is not certain about a variable with parentheses, which can hold a quote", () => {
    expect(readSql("sqlite", "INSERT INTO t VALUES (@a(')); UPDATE t SET a = 1; --'").uncertain).toBe(true);
    expect(readSql("sqlite", "CREATE TABLE a$b(id int)").uncertain).toBe(false);
  });
});

describe("readSql for MySQL", () => {
  const read = (sql: string, sqlMode?: string) => texts("mysql", sql, sqlMode);

  it("reads backslash escapes in values, but not in names", () => {
    expect(read(String.raw`INSERT INTO t VALUES ('it\'s; one', "a\"; b"); SELECT 2`)).toHaveLength(2);
    expect(read("INSERT INTO t (`a\\`) VALUES (1); SELECT 2")).toHaveLength(2);
  });

  it("follows the SQL mode of the connection", () => {
    expect(read(String.raw`SELECT 'C:\'; SELECT 2`, "STRICT_TRANS_TABLES,NO_BACKSLASH_ESCAPES")).toHaveLength(2);
    expect(read(String.raw`SELECT "a\"; SELECT 2`, "ANSI_QUOTES")).toHaveLength(2);
    expect(read(String.raw`SELECT 'a\'; SELECT 2'`, "ANSI_QUOTES")).toHaveLength(1);
  });

  it("reads -- as a comment only before a space, and # always", () => {
    const { code } = readSql("mysql", "INSERT INTO t VALUES (1--LOAD_FILE('a')); -- LOAD_FILE\n# GRANT\r REVOKE\nSELECT 2");
    expect(code).toContain("1--LOAD_FILE('~')");
    expect(code.match(/LOAD_FILE/g)).toHaveLength(1);
    expect(code).not.toMatch(/GRANT|REVOKE/);
  });

  it("keeps the content of version comments in the code, because the server runs it", () => {
    const { code, statements, uncertain } = readSql("mysql", [
      "/*!40101 SET SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;",
      "CREATE TABLE t (id int) /*!50100 PARTITION BY HASH (id) */;",
      "INSERT INTO t VALUES (/*!50000LOAD_FILE('a')*/) /*M!100100 , (REVOKE) */;",
    ].join("\n"));
    expect(uncertain).toBe(false);
    expect(code).toMatch(/\bLOAD_FILE\('~'\)/);
    expect(code).toContain("REVOKE");
    expect(statements.map(statement => statement.text)).toEqual([
      "SET SQL_MODE='NO_AUTO_VALUE_ON_ZERO'",
      "CREATE TABLE t (id int) /*!50100 PARTITION BY HASH (id) */",
      "INSERT INTO t VALUES (/*!50000LOAD_FILE('a')*/) /*M!100100 , (REVOKE) */",
    ]);
  });

  it("is not certain when a skipped version comment would end somewhere else", () => {
    for (const comment of ["/*!99999 ' */", "/*!99999 -- */", "/*!99999 /* a */ */", "/*!99999 a; b */", "/*!99999 a", "/*+ QB_NAME(`a`) */"]) {
      expect(readSql("mysql", `INSERT INTO t VALUES (1) ${comment}; -- '`).uncertain).toBe(true);
    }
  });

  it.each([
    "SET NAMES utf8mb4", "SET NAMES 'utf8' COLLATE 'utf8_general_ci'", "SET FOREIGN_KEY_CHECKS=0", "SET AUTOCOMMIT = 0", 'SET time_zone = "+00:00"',
    'SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO"', "SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='STRICT_TRANS_TABLES,NO_ZERO_DATE'",
    "SET @@SESSION.SQL_LOG_BIN= 0", "SET @@GLOBAL.GTID_PURGED=/*!80000 '+'*/ ''", "SET character_set_client = utf8mb4",
    // Import SQL does not run these: the text is always sent as UTF-8.
    "SET NAMES gbk", "SET NAMES DEFAULT", "SET character_set_client = sjis",
  ])("goes on after a setting that does not change how SQL is read: %s", statement => {
    expect(readSql("mysql", `${statement}; SELECT 1`).uncertain).toBe(false);
  });

  it.each([
    "SET sql_mode='NO_BACKSLASH_ESCAPES'", "SET sql_mode = 'ansi'", "SET sql_mode=1048576", "SET sql_mode=@@GLOBAL.sql_mode",
    "SET foreign_key_checks=0, sql_mode='ANSI_QUOTES'", "SET foreign_key_checks=0, `sql_mode`='ANSI_QUOTES'",
    "SET foreign_key_checks=0 /*!50000 , sql_mode='ANSI_QUOTES' */", "/*!40101 SET sql_mode='ANSI_QUOTES' */",
  ])("is not certain after a setting that can change how SQL is read: %s", statement => {
    expect(readSql("mysql", `${statement}; SELECT 1`).uncertain).toBe(true);
  });

  it("goes on in the SQL mode that the file sets", () => {
    const { statements, uncertain } = readSql("mysql", String.raw`SELECT 'C:\'; SET sql_mode=''; SELECT 'it\'s; one'; SELECT 2`, "NO_BACKSLASH_ESCAPES");
    expect(statements).toHaveLength(4);
    expect(uncertain).toBe(false);
  });
});

describe("speed", () => {
  // Reading the rest of the file again at every character would take minutes here.
  it.each(DIALECTS)("reads long runs of unusual text in one pass (%s)", type => {
    for (const part of ["'", "/*", "/*!", "$", "$a$ ", "E'a' ", "--", ":", "@a", "[", "\"a\" ", "SET @a=1;", "SET a=(", "/*!1 SET a=1 */;", ":="]) {
      readSql(type, part.repeat(Math.floor(300_000 / part.length)));
    }
  }, 20_000);
});
