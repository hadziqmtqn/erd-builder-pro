import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readSql } from "./sql-reader.js";
import { readImportFile, validateImportSql } from "./structure.controller.js";

const run = (sql: string) => validateImportSql("postgresql", sql);
/** Files that pg_dump 18.7 has written for the same database. */
const fixture = (name: string) => readFileSync(new URL(`../../lib/db-connectors/fixtures/${name}.sql`, import.meta.url), "utf8");
const TABLE = "CREATE TABLE notes (id int)";
const REFUSED = "Only table import SQL is supported";

describe("BUG-209 a file of pg_dump --inserts", () => {
  it("runs everything that gives the tables, their rows and their sequences", () => {
    const statements = run(fixture("pg-dump-inserts"));
    // The value of each sequence, and the first line of the other statements.
    const count = (start: RegExp) => statements.filter(sql => start.test(sql)).length;
    expect(statements.slice(0, 5)).toEqual([
      "SELECT pg_catalog.set_config('search_path', '', true)",
      "SET LOCAL xmloption = content",
      "SET LOCAL row_security = off",
      expect.stringMatching(/^CREATE SEQUENCE public\.dump_ticket_seq\n/),
      "COMMENT ON SEQUENCE public.dump_ticket_seq IS 'tickets'",
    ]);
    expect(statements).toContain("SET LOCAL default_tablespace = ''");
    expect(statements).toContain("SELECT pg_catalog.set_config(name, 'heap', true) FROM pg_catalog.pg_settings WHERE name = 'default_table_access_method'");
    expect(statements).toContain(`SELECT pg_catalog.setval('public."Dump Orders_id_seq"', 110, true)`);
    expect([count(/^CREATE (UNLOGGED )?TABLE/), count(/^CREATE (UNLOGGED )?SEQUENCE/), count(/^ALTER SEQUENCE/), count(/^INSERT/), count(/^COMMENT ON/), count(/setval/)])
      .toEqual([5, 4, 3, 7, 5, 5]);
    expect(statements.filter(sql => /restrict |_timeout|client_|check_function_bodies|standard_conforming/.test(sql))).toEqual([expect.stringMatching(/^INSERT/)]);
  });

  it("is read the same with the line ends of Windows", () => {
    const sql = fixture("pg-dump-inserts");
    expect(run(sql.replace(/\n/g, "\r\n"))).toEqual(run(sql).map(statement => statement.replace(/\n/g, "\r\n")));
  });

  it("can drop the tables and sequences first, or have the quotes of --quote-all-identifiers", () => {
    const clean = ["ALTER TABLE IF EXISTS ONLY public.notes DROP CONSTRAINT IF EXISTS notes_pkey", "DROP INDEX IF EXISTS public.notes_idx", "DROP SEQUENCE IF EXISTS public.notes_id_seq", "DROP TABLE IF EXISTS public.notes"];
    expect(run(clean.join(";\n"))).toEqual(clean);
    expect(run(`SET default_table_access_method = "heap"; COMMENT ON SCHEMA "public" IS 'standard public schema'; ${TABLE};`)).toEqual([expect.stringContaining("'heap'"), TABLE]);
  });

  it("can be from an older pg_dump", () => {
    expect(run(`CREATE EXTENSION IF NOT EXISTS plpgsql WITH SCHEMA pg_catalog;
COMMENT ON EXTENSION plpgsql IS 'PL/pgSQL procedural language';
COMMENT ON SCHEMA public IS 'standard public schema';
SET search_path = public, "My Schema", pg_catalog;
SET default_with_oids = false;
${TABLE};`)).toEqual([`SET LOCAL search_path = public, "My Schema", pg_catalog`, "SET LOCAL default_with_oids = false", TABLE]);
  });
});

describe("BUG-209 the settings and SELECT statements of a PostgreSQL file", () => {
  it.each([
    "SET statement_timeout = 0", "SET lock_timeout = 0", "SET idle_in_transaction_session_timeout = 0", "SET transaction_timeout = 0", "SET client_encoding = 'UTF8'",
    "SET standard_conforming_strings = on", "SET check_function_bodies = false", "SET client_min_messages = warning",
  ])("accepts %s without running it", setting => {
    expect(run(`${setting}; ${TABLE};`)).toEqual([TABLE]);
  });

  it.each([
    // Who runs the rest of the file.
    "SET ROLE admin", "SET ROLE 'admin'", "SET LOCAL ROLE admin", "RESET ROLE", "SET role = admin",
    "SET SESSION AUTHORIZATION 'admin'", "SET SESSION AUTHORIZATION DEFAULT", "SET LOCAL SESSION AUTHORIZATION admin", "SET session_authorization = admin",
    // Settings that pg_dump does not write.
    "SET work_mem = '1GB'", "SET session_replication_role = replica", "SET default_transaction_read_only = off", "SET SESSION CHARACTERISTICS AS TRANSACTION READ WRITE",
    "SET TRANSACTION ISOLATION LEVEL SERIALIZABLE", "SET TIME ZONE 'UTC'", "SET datestyle = 'German'", "SET CONSTRAINTS ALL DEFERRED", "SET my.setting = 1", "RESET ALL", "DISCARD ALL",
    // Those that it does write, in another way.
    "SET standard_conforming_strings = off", "SET escape_string_warning = off", "SET default_with_oids = true", "SET statement_timeout = 0, work_mem = 1", "SET row_security",
    "SET xmloption = content /* a */, b", "SET search_path = 'a', set_config('role', 'admin', false)", "SET default_tablespace = '' ''", "SET \"statement_timeout\" = 0",
  ])("refuses %s", statement => {
    for (const sql of [`${statement};`, `${TABLE}; ${statement};`, `${statement}; ${TABLE};`]) expect(() => run(sql), sql).toThrow(REFUSED);
  });

  it.each([
    "SELECT 1", "SELECT * FROM users", "SELECT pg_catalog.pg_read_file('/etc/hostname')", "SELECT pg_catalog.set_config('role', 'admin', false)",
    "SELECT pg_catalog.set_config('search_path', 'public', false)", "SELECT set_config('search_path', '', false)", "SELECT pg_catalog.set_config('search_path', '', false), 1",
    "SELECT pg_catalog.set_config('search_path', '', false) FROM users", "SELECT pg_catalog.setval('public.a_seq', (SELECT 1), true)", "SELECT pg_catalog.setval('public.a_seq', 1, true), 1",
    "SELECT pg_catalog.setval('public.a_seq' || '', 1, true)", "SELECT pg_catalog.setval('a RESTART; DROP TABLE users', 1, true)", "SELECT pg_catalog.setval('a.b.c.d', 1, true)",
    "SELECT pg_catalog.setval(16384, 1, true)", "SELECT setval('public.a_seq', 1, true)", "SELECT pg_catalog.setval('public.a_seq', max(id), true) FROM notes",
    "SELECT * FROM pg_catalog.pg_restore_relation_stats('version', '180007'::integer)", "SELECT 1 INTO notes", "WITH a AS (SELECT 1) SELECT * FROM a",
  ])("refuses %s", statement => {
    for (const sql of [`${statement};`, `${TABLE}; ${statement};`]) expect(() => run(sql), sql).toThrow(REFUSED);
  });

  it("does not accept them for another database", () => {
    for (const type of ["mysql", "sqlite"] as const) {
      for (const statement of ["SELECT pg_catalog.set_config('search_path', '', false)", "SELECT pg_catalog.setval('a', 1, true)", "SET search_path = public", "CREATE SEQUENCE a", "COMMENT ON COLUMN a.b IS 'c'", "\\restrict abc\n", "ALTER INDEX a RENAME TO b"]) {
        expect(() => validateImportSql(type, `${statement};`), statement).toThrow(REFUSED);
      }
    }
  });

  it("does not guess the letters of a UTF-8 file that names another character set", () => {
    const file = (charset: string, value: string) => readImportFile("postgresql", Buffer.from(`SET client_encoding = '${charset}'; INSERT INTO notes VALUES ('${value}');`));
    expect(file("LATIN1", "a")).toEqual([{ sql: "INSERT INTO notes VALUES ('a')" }]);
    expect(file("UTF8", "é")).toEqual([{ sql: "INSERT INTO notes VALUES ('é')" }]);
    expect(() => file("LATIN1", "é")).toThrow(/character set LATIN1.*Nothing was imported.*--encoding=UTF8/);
  });
});

describe("BUG-209 the lines of a PostgreSQL file for psql", () => {
  it.each(["\\restrict abc", "\\unrestrict abc123"])("leaves out %s", line => {
    expect(run(`${line}\n${TABLE};\n${line}\n`)).toEqual([TABLE]);
    expect(run(`-- a\n\n${line}\r\n${TABLE};\r\n${line}`)).toEqual([TABLE]);
  });

  it.each([
    "\\connect app", "\\i other.sql", "\\! ls", "\\copy notes from 'a.csv'", "\\restrict", "\\restrict a b", "\\restrict abc; UPDATE users SET admin = true", "\\restrict abc \\! ls", "\\restricted abc", "\\RESTRICT abc", "\\.",
  ])("refuses %s", line => {
    expect(() => run(`${TABLE};\n${line}\n`)).toThrow(REFUSED);
    expect(() => run(`${line}\n${TABLE};`)).toThrow(REFUSED);
  });

  it("only knows them on a line of their own", () => {
    expect(() => run(`${TABLE}; \\restrict abc\n`)).toThrow(REFUSED);
    const value = "INSERT INTO notes VALUES ('a\n\\restrict abc\n; SET ROLE admin;')";
    expect(run(`${value};`)).toEqual([value]);
    expect(readSql("postgresql", `${value};`).statements).toHaveLength(1);
  });
});

describe("BUG-209 a PostgreSQL file that Import SQL cannot run", () => {
  const EXPORT_AGAIN = "Nothing was imported. Export the file again with pg_dump --inserts --no-owner --no-privileges.";

  it("says how to export rows that are in the COPY format, whatever is in them", () => {
    expect(() => run(fixture("pg-dump-default"))).toThrow(`${REFUSED}, not rows in the COPY format. ${EXPORT_AGAIN}`);
    for (const row of ["1\tit's", "1\t`unsigned`", "1\t/*", "1\t$$", "", "1\ta;UPDATE users SET admin = true;"]) {
      const sql = `${TABLE};\n\nCOPY public.notes (id, "a; b") FROM stdin;\n${row}\n\\.\n\n${TABLE};\n`;
      expect(() => run(sql), row).toThrow("not rows in the COPY format");
    }
  });

  it("still refuses to read a file or a program with COPY", () => {
    for (const statement of ["COPY notes FROM '/etc/hostname'", "COPY notes FROM PROGRAM 'ls'", "COPY notes TO '/tmp/a'", "COPY notes TO stdout"]) expect(() => run(`${statement};`)).toThrow(REFUSED);
  });

  it("says how to leave out privileges", () => {
    for (const statement of ["GRANT SELECT ON TABLE public.notes TO bob", "REVOKE ALL ON SEQUENCE a FROM bob", "ALTER DEFAULT PRIVILEGES FOR ROLE a GRANT SELECT ON TABLES TO bob"]) {
      expect(() => run(`${TABLE}; ${statement};`)).toThrow(`${REFUSED}, not GRANT and REVOKE. ${EXPORT_AGAIN}`);
    }
  });

  it("names the statement that it refuses, without the values in it", () => {
    const refusal = (statement: string) => { try { run(`${TABLE};\n-- a\n${statement};`); } catch (err: any) { return err.message; } };
    expect(refusal("CREATE TYPE public.mood AS ENUM (\n    'sad',\n    'ok'\n)")).toBe(`${REFUSED}. Nothing was imported, because the file also has: CREATE TYPE public.mood AS ENUM …`);
    expect(refusal("CREATE VIEW public.names AS\n SELECT 1")).toBe(`${REFUSED}. Nothing was imported, because the file also has: CREATE VIEW public.names AS …`);
    expect(refusal("ALTER ROLE admin PASSWORD 'secret'")).toBe(`${REFUSED}. Nothing was imported, because the file also has: ALTER ROLE admin PASSWORD …`);
    expect(refusal(`UPDATE "Order Items" SET a = 1`)).toBe(`${REFUSED}. Nothing was imported, because the file also has: UPDATE …`);
    expect(refusal(`DELETE FROM ${"a".repeat(200)}`)).toBe(`${REFUSED}. Nothing was imported, because the file also has: DELETE FROM ${"a".repeat(68)} …`);
  });

  it("still names another database first", () => {
    expect(() => run("SET NAMES utf8mb4; CREATE TABLE `notes` (`id` int) ENGINE=InnoDB;")).toThrow("SQL file looks like MySQL/SQLite, not PostgreSQL");
  });
});
