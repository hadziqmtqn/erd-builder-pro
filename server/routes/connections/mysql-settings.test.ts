import { describe, expect, it } from "vitest";
import { readSql } from "./sql-reader.js";
import { validateImportSql } from "./structure.controller.js";

const run = (sql: string, sqlMode?: string) => validateImportSql("mysql", sql, sqlMode);
const TABLE = "CREATE TABLE notes (id int)";

/** The start and end that every mysqldump file has. */
const dump = (body: string) => `/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!50503 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
${body}
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;
`;

describe("BUG-198 the settings of a MySQL file", () => {
  it("runs the ones of mysqldump that decide what the rows become", () => {
    expect(run(dump(`${TABLE};\n/*!40000 ALTER TABLE notes DISABLE KEYS */;`))).toEqual([
      "SET @OLD_TIME_ZONE=@@TIME_ZONE",
      "SET TIME_ZONE='+00:00'",
      "SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0",
      "SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO'",
      TABLE,
      "SET TIME_ZONE=@OLD_TIME_ZONE",
      "SET SQL_MODE=@OLD_SQL_MODE",
      "SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS",
    ]);
  });

  it("accepts START TRANSACTION where the database has it", () => {
    const sql = `START TRANSACTION; ${TABLE}; COMMIT; start transaction with consistent snapshot;`;
    expect(run(sql)).toEqual([TABLE]);
    expect(validateImportSql("postgresql", sql)).toEqual([TABLE]);
    expect(() => validateImportSql("sqlite", sql)).toThrow("Only table import SQL is supported");
  });

  it("keeps the saved value and the setting that follows it in one statement", () => {
    expect(run("SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0; SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='TRADITIONAL,ALLOW_INVALID_DATES';"))
      .toEqual(["SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='TRADITIONAL,ALLOW_INVALID_DATES'"]);
  });

  it("runs a variable that the rows can use", () => {
    expect(run("SET @first = 5, @name := CONCAT('a, b', 'c'); INSERT INTO notes VALUES (@first);"))
      .toEqual(["SET @first = 5, @name := CONCAT('a, b', 'c')", "INSERT INTO notes VALUES (@first)"]);
  });

  it.each([
    "SET NAMES latin1", "SET NAMES 'gbk' COLLATE 'gbk_bin'", "SET CHARACTER SET sjis", "SET character_set_client = binary", "SET @@session.collation_connection = latin1_bin",
    "SET AUTOCOMMIT = 0", "SET UNIQUE_CHECKS=0", "SET SQL_NOTES=0", "/*M!100616 SET @OLD_NOTE_VERBOSITY=@@NOTE_VERBOSITY, NOTE_VERBOSITY=0 */",
    "SET @MYSQLDUMP_TEMP_LOG_BIN = @@SESSION.SQL_LOG_BIN", "SET @@SESSION.SQL_LOG_BIN= 0", "SET @@GLOBAL.GTID_PURGED=/*!80000 '+'*/ 'a:1-5'",
    // The end of a dump without its start: there is nothing to go back to.
    "SET SQL_MODE=@OLD_SQL_MODE", "/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */",
  ])("accepts %s without running it", statement => {
    expect(run(`${statement}; ${TABLE};`)).toEqual([TABLE]);
  });

  it("refuses any other setting, wherever it is", () => {
    for (const setting of [
      "wait_timeout=1", "SESSION wait_timeout=1", "@@wait_timeout=1", "GLOBAL sql_mode=''", "@@GLOBAL.time_zone='+00:00'", "PERSIST sql_mode=''",
      "@@PERSIST_ONLY.sql_mode=''", "`sql_mode`=''", "PASSWORD='a'", "ROLE admin", "TRANSACTION READ ONLY", "STATEMENT sql_mode='' FOR SELECT 1", "",
    ]) {
      for (const sql of [
        `SET ${setting};`, `/*!40101 SET ${setting} */;`, `SET sql_mode='', ${setting};`, `SET @a=1, ${setting};`, `SET @a=(1), ${setting}, @b='a, b';`,
        `/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, ${setting} */;`, `SET foreign_key_checks=0 /*!50000 , ${setting} */;`,
        `/*!40101 SET sql_mode='' */ /*!50000 , ${setting} */;`, `SET sql_mode='' /* ' */, ${setting} -- '\n;`,
      ]) {
        expect(() => run(`${sql} ${TABLE};`), sql).toThrow("Only table import SQL is supported");
      }
    }
  });

  it("runs what it has checked, without the comments that a server may skip", () => {
    expect(run(`SET foreign_key_checks=0, /*!99999 @a= */ wait_timeout=1 /* b */ -- c\n; ${TABLE};`)).toEqual([
      `SET foreign_key_checks=0, @a=${" ".repeat(4)}wait_timeout=1`, TABLE,
    ]);
  });

  it("refuses a setting that MySQL may read in another way", () => {
    const hidden = String.raw`@a='\', wait_timeout=1, @b=\''`;
    expect(run(`SET ${hidden};`)).toEqual([`SET ${hidden}`]);
    for (const before of [
      "SET sql_mode='NO_BACKSLASH_ESCAPES';", "SET sql_mode=DEFAULT;", "SET sql_mode=1048576;", "SET @m='NO_BACKSLASH_ESCAPES'; SET sql_mode=@m;",
      "SET @m=''; INSERT INTO notes SELECT @m:='NO_BACKSLASH_ESCAPES'; SET sql_mode=@m;", "SET @m=''; SET sql_mode=IFNULL(@m,'')+1048576;",
    ]) {
      expect(() => run(`${before} SET ${hidden};`), before).toThrow("Only table import SQL is supported");
    }
    expect(() => run(`SET ${hidden};`, "NO_BACKSLASH_ESCAPES")).toThrow("Only table import SQL is supported");
    // An end mark in quotes: where this comment ends depends on the server.
    expect(() => run("/*!1 SET @a=' */ /*!1 , @c=' , wait_timeout=1, @d=' , @e=' */;")).toThrow("Only table import SQL is supported");
    expect(() => run("SET @a=1 /*!1 , @b='(' , wait_timeout=1, @c=')';")).toThrow("Only table import SQL is supported");
  });
});

describe("BUG-198 the SQL mode of a MySQL file", () => {
  const values = String.raw`INSERT INTO notes VALUES ('it\'s; how to grant it');`;

  it.each(["", "ANSI_QUOTES", "NO_BACKSLASH_ESCAPES"])("reads a dump in the mode that it sets, and the rest in the one of the connection (%s)", sqlMode => {
    const sql = dump(values);
    const { statements, uncertain } = readSql("mysql", sql, sqlMode);
    expect(uncertain).toBe(false);
    expect(statements.map(statement => statement.text)).toContain(values.slice(0, -1));
    expect(run(sql, sqlMode)).toContain(values.slice(0, -1));
    expect(readSql("mysql", `${sql}SELECT 'C:\\'; SELECT 2`, sqlMode).statements).toHaveLength(statements.length + (sqlMode === "NO_BACKSLASH_ESCAPES" ? 2 : 1));
  });

  it("knows the mode that HeidiSQL and Sequel Ace go back to", () => {
    for (const sql of [
      `/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */; ${values} /*!40101 SET SQL_MODE=IFNULL(@OLD_SQL_MODE, '') */;`,
      `/*!40101 SET @OLD_SQL_MODE='NO_AUTO_VALUE_ON_ZERO', SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */; ${values} /*!40101 SET SQL_MODE=@OLD_SQL_MODE */;`,
      `${values} /*!40101 SET SQL_MODE=IFNULL(@OLD_SQL_MODE, '') */;`,
      `${values} /*!40101 SET SQL_MODE=@OLD_SQL_MODE */;`,
    ]) {
      expect(readSql("mysql", sql).uncertain, sql).toBe(false);
      expect(run(sql)).toContain(values.slice(0, -1));
    }
  });

  it("removes a default from a table by the mode that the table is read in", () => {
    const table = String.raw`CREATE TABLE notes (id int COMMENT 'it\'s, a text default b', body text DEFAULT NULL)`;
    expect(run(`SET sql_mode=''; ${table};`, "NO_BACKSLASH_ESCAPES").at(-1)).toBe(table.replace(" DEFAULT NULL", ""));
  });
});
