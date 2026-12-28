import { describe, expect, it } from "vitest";
import initSqlJs from "sql.js";
import { sqliteConnector } from "../../lib/db-connectors/sqlite.js";
import { postgresqlConnector } from "../../lib/db-connectors/postgresql.js";
import { buildRecordDelete, buildRecordInsert, buildRecordUpdate, buildRecordWhere, validateRecordValues } from "./catalogs.controller.js";
import { buildRecordOrder, executeInTransaction, fetchTableInfo, tableSqlFor, validateDefaultColumns } from "./record-helpers.js";
import { buildExplainQuery, buildLimitedSelectQuery, normalizeSelectQuery } from "./query-helpers.js";
import { buildConstraintStatements, buildCreateTableSql, buildStructureStatements, removedEnumValues } from "./structure-helpers.js";
import { buildIndexStatements } from "./structure-index.js";
import { extractMySqlCreatedTables, MAX_SQL_IMPORT_BYTES, normalizeMySqlCreateTableDefaults, validateImportSql } from "./structure.controller.js";
import { assertDestructiveAllowed, assertWritable, normalizeConnectionSecurity } from "../../lib/db-connectors/security.js";

describe("connection security", () => {
  it("normalizes limits and enforces read-only/destructive guards", () => {
    const info = normalizeConnectionSecurity({ type: "postgresql", database: "app", queryTimeoutMs: 999999 } as any);
    expect(info).toMatchObject({ environment: "development", safeMode: "protected", sslMode: "disable", queryTimeoutMs: 600000 });
    expect(() => assertDestructiveAllowed(info, "users", "wrong")).toThrow('Type "users"');
    expect(() => assertDestructiveAllowed(info, "users", "users")).not.toThrow();
    expect(() => assertWritable({ ...info, safeMode: "read-only" })).toThrow("read-only Safe Mode");
  });
});

describe("custom query helpers", () => {
  it("allows one read-only SELECT/WITH statement", () => {
    expect(normalizeSelectQuery(" SELECT * FROM users; ")).toBe("SELECT * FROM users");
    expect(() => normalizeSelectQuery("UPDATE users SET name = 'x'")).toThrow("Only SELECT queries are allowed");
    expect(() => normalizeSelectQuery("SELECT 1; SELECT 2")).toThrow("Only one SQL statement is allowed");
    expect(() => normalizeSelectQuery("WITH changed AS (DELETE FROM users RETURNING id) SELECT * FROM changed")).toThrow("Only read-only SQL queries are allowed");
  });

  it("accepts keywords and semicolons inside literals or comments but never hides real code", () => {
    expect(normalizeSelectQuery("SELECT 'update; drop table x' AS note")).toBe("SELECT 'update; drop table x' AS note");
    expect(normalizeSelectQuery('SELECT "delete" FROM t WHERE name = \'it\'\'s; ok\'')).toBe('SELECT "delete" FROM t WHERE name = \'it\'\'s; ok\'');
    expect(normalizeSelectQuery("-- create report;\nSELECT 1 /* insert; */ FROM t; -- done;")).toBe("SELECT 1 /* insert; */ FROM t");
    expect(normalizeSelectQuery("SELECT `drop` FROM t")).toBe("SELECT `drop` FROM t");
    // Still rejected: real statements, ambiguous quoting falls back to the strict raw check.
    expect(() => normalizeSelectQuery("SELECT 'a'; DROP TABLE t")).toThrow("Only one SQL statement");
    expect(() => normalizeSelectQuery("SELECT E'a\\'', 1; SET SESSION CHARACTERISTICS AS TRANSACTION READ WRITE; SELECT ''")).toThrow();
    expect(() => normalizeSelectQuery("SELECT 'path\\dir' AS p")).not.toThrow();
    expect(() => normalizeSelectQuery("SELECT 'path\\dir; update' AS p")).toThrow();
    expect(() => normalizeSelectQuery("SELECT 1 /*!50000 , (DELETE FROM t) */")).toThrow();
    expect(() => normalizeSelectQuery("SELECT 1--1; DROP TABLE t")).toThrow("Only one SQL statement");
    expect(() => normalizeSelectQuery("SELECT 1 # ; DROP TABLE t")).toThrow("Only one SQL statement");
    expect(() => normalizeSelectQuery("SELECT 'unterminated; drop")).toThrow();
    expect(() => normalizeSelectQuery("/* a /* b */ ; DROP TABLE t; */ SELECT 1")).toThrow();
    expect(() => normalizeSelectQuery("-- SELECT\nDELETE FROM t")).toThrow("Only SELECT queries are allowed");
    expect(buildLimitedSelectQuery("SELECT 1 -- trailing comment", 10).sql).toBe("SELECT * FROM (SELECT 1) AS erdbpro_limited_query LIMIT 11");
  });

  it("bounds executable Note query results without trusting the requested limit", () => {
    expect(buildLimitedSelectQuery("SELECT * FROM users", 100)).toEqual({
      sql: "SELECT * FROM (SELECT * FROM users) AS erdbpro_limited_query LIMIT 101",
      maxRows: 100,
    });
    expect(buildLimitedSelectQuery("SELECT 1", 50_000).maxRows).toBe(500);
  });

  it("builds EXPLAIN only after read-only validation", () => {
    expect(buildExplainQuery("SELECT * FROM users")).toBe("EXPLAIN SELECT * FROM users");
    expect(() => buildExplainQuery("DELETE FROM users")).toThrow("Only SELECT queries are allowed");
  });
});

describe("catalog type metadata", () => {
  it("loads PostgreSQL declared types with precision", async () => {
    let query = "";
    await postgresqlConnector.fetchSchema({ query: async (sql: string) => {
      query = sql;
      return { rows: [] };
    } }, {} as any);
    expect(query).toContain("pg_catalog.format_type(a.atttypid, a.atttypmod)");
  });

  it("reads only real CHECK constraints so implicit NOT NULL rows never reach structure SQL", async () => {
    let query = "";
    await postgresqlConnector.fetchSchema({ query: async (sql: string) => { query = sql; return { rows: [] }; } }, {} as any);
    expect(query).toContain("con.contype = 'c'");
    expect(query).not.toContain("information_schema.check_constraints");
  });

  it("reads PostgreSQL keys by constraint id, because two tables can use the same constraint name", async () => {
    let query = "";
    await postgresqlConnector.fetchSchema({ query: async (sql: string) => { query = sql; return { rows: [] }; } }, {} as any);
    expect(query).toContain("pk.contype = 'p'");
    expect(query).toContain("fk.contype = 'f'");
    expect(query).not.toMatch(/information_schema\.(table_constraints|key_column_usage|constraint_column_usage|referential_constraints)/);
  });
});

describe("validateImportSql", () => {
  it("accepts table import SQL and rejects obvious wrong-driver files", () => {
    expect(validateImportSql("postgresql", 'CREATE TABLE "users" ("id" integer); INSERT INTO "users" ("id") VALUES (1);')).toHaveLength(2);
    expect(validateImportSql("mysql", '-- dump\n/* table */\nCREATE TABLE `users` (`id` int);')).toEqual(['CREATE TABLE `users` (`id` int)']);
    expect(validateImportSql("mysql", "CREATE FULLTEXT INDEX `words` ON `users` (`name`); CREATE SPATIAL INDEX `place` ON `users` (`place`); CREATE UNIQUE INDEX `name` ON `users` (`name`(10));")).toHaveLength(3);
    expect(() => validateImportSql("mysql", "CREATE USER `words`;")).toThrow("Only table import SQL");
    expect(() => validateImportSql("postgresql", "CREATE TABLE `users` (`id` int AUTO_INCREMENT);")).toThrow("not PostgreSQL");
    expect(() => validateImportSql("mysql", 'CREATE TABLE "users" ("id" serial);')).toThrow("not MySQL");
    expect(() => validateImportSql("sqlite", "CREATE TABLE users (id int) ENGINE=InnoDB;")).toThrow("incompatible with SQLite");
  });

  it("accepts common MySQL dump controls and leaves out the ones that do not change the rows", () => {
    const statements = validateImportSql("mysql", [
      "# mysqldump",
      "SET @OLD_SQL_MODE=@@SQL_MODE;",
      "SET @@GLOBAL.GTID_PURGED='';",
      "DROP TABLE IF EXISTS `users`;",
      "CREATE TABLE `users` (`id` int);",
      "LOCK TABLES `users` WRITE;",
      "INSERT INTO `users` VALUES (1);",
      "UNLOCK TABLES;",
    ].join("\n"));

    expect(statements).toEqual([
      "SET @OLD_SQL_MODE=@@SQL_MODE",
      "DROP TABLE IF EXISTS `users`",
      "CREATE TABLE `users` (`id` int)",
      "INSERT INTO `users` VALUES (1)",
    ]);
  });

  it("extracts created MySQL table names for failed-import cleanup", () => {
    expect(extractMySqlCreatedTables([
      "CREATE TABLE IF NOT EXISTS `app`.`Users` (`id` int)",
      "CREATE TABLE `posts` (`id` int)",
      "CREATE TABLE `posts` (`id` int)",
    ])).toEqual(["Users", "posts"]);
  });

  it("allows SQL files larger than the old 2 MB limit", () => {
    const sql = `-- ${"x".repeat(2_100_000)}\nCREATE TABLE \`large_dump\` (\`id\` int);`;
    expect(Buffer.byteLength(sql)).toBeGreaterThan(2_000_000);
    expect(Buffer.byteLength(sql)).toBeLessThan(MAX_SQL_IMPORT_BYTES);
    expect(validateImportSql("mysql", sql)).toHaveLength(1);
  });

  it("keeps semicolons inside MySQL escaped string values", () => {
    expect(validateImportSql("mysql", "INSERT INTO `notes` VALUES ('It\\'s a value; still one row'); CREATE TABLE `next` (`id` int);"))
      .toHaveLength(2);
  });

  it("removes unsupported MySQL defaults from large-value columns", () => {
    expect(normalizeMySqlCreateTableDefaults("CREATE TABLE `sessions` (\n  `user_agent` text DEFAULT NULL,\n  `payload` longtext NOT NULL,\n  `meta` json DEFAULT NULL,\n  `name` varchar(255) DEFAULT NULL\n)"))
      .toContain("`user_agent` text,");
    expect(normalizeMySqlCreateTableDefaults("CREATE TABLE `sessions` (\n  `user_agent` text DEFAULT NULL,\n  `payload` longtext NOT NULL,\n  `meta` json DEFAULT NULL,\n  `name` varchar(255) DEFAULT NULL\n)"))
      .toContain("`meta` json,");
    expect(normalizeMySqlCreateTableDefaults("CREATE TABLE `sessions` (\n  `user_agent` text DEFAULT NULL,\n  `payload` longtext NOT NULL,\n  `meta` json DEFAULT NULL,\n  `name` varchar(255) DEFAULT NULL\n)"))
      .toContain("`name` varchar(255) DEFAULT NULL");
  });

  it("leaves the text of values, names and comments as it is when it removes a default", () => {
    const table = "CREATE TABLE `sessions` (`id` int COMMENT 'plain text default value', `a text default` int, `agent` text";
    expect(normalizeMySqlCreateTableDefaults(`${table} DEFAULT 'it\\'s, b text' COMMENT 'x')`)).toBe(`${table} COMMENT 'x')`);
    expect(normalizeMySqlCreateTableDefaults(`${table} DEFAULT 'x, b text) SELECT load_file("a") -- ')`)).toBe(`${table})`);
    expect(normalizeMySqlCreateTableDefaults(`${table} DEFAULT 'C:\\', b text DEFAULT 'C:\\')`, "NO_BACKSLASH_ESCAPES")).toBe(`${table}, b text)`);
  });
});

describe("buildRecordWhere", () => {
  const columns = new Set(["email", "role"]);

  it("builds PostgreSQL LIKE filters with valid placeholders and case-insensitive search", () => {
    const where = buildRecordWhere("postgresql", [
      { enabled: true, column: "email", operator: "LIKE", value: "%admin%" },
      { enabled: true, column: "role", operator: "CONTAINS", value: "owner" },
    ], columns);

    expect(where).toEqual({
      sql: ' WHERE CAST("email" AS TEXT) ILIKE $1 AND CAST("role" AS TEXT) ILIKE $2',
      params: ["%admin%", "%owner%"],
    });
  });

  it("builds PostgreSQL update statements with valid placeholders", () => {
    const update = buildRecordUpdate("postgresql", { email: "admin@example.com" }, { id: 7 }, new Set(["id", "email"]));

    expect(update).toEqual({
      sql: ' SET "email" = $1 WHERE "id" = $2',
      params: ["admin@example.com", 7],
    });
  });

  it("rejects unsafe record updates before sending them to the database", () => {
    const columns = new Map<string, any>([
      ["id", { name: "id", type: "integer", is_pk: true, is_nullable: false }],
      ["email", { name: "email", type: "character varying", is_nullable: false, max_length: 10 }],
      ["role", { name: "role", type: "users_role", is_nullable: false, enum_values: ["admin", "user"] }],
      ["price", { name: "price", type: "numeric", is_nullable: false, numeric_precision: 5, numeric_scale: 2 }],
      ["meta", { name: "meta", type: "jsonb", is_nullable: true }],
    ]);

    expect(() => validateRecordValues("postgresql", { id: 8 }, columns)).toThrow("Primary key column cannot be updated");
    expect(() => validateRecordValues("postgresql", { email: null }, columns)).toThrow("Column cannot be null");
    expect(() => validateRecordValues("postgresql", { email: "too-long@example.com" }, columns)).toThrow("Value too long");
    expect(() => validateRecordValues("postgresql", { role: "owner" }, columns)).toThrow("Invalid enum value");
    expect(() => validateRecordValues("postgresql", { price: 1234.56 }, columns)).toThrow("numeric precision");
    expect(() => validateRecordValues("postgresql", { price: 12.345 }, columns)).toThrow("numeric scale");
    expect(() => validateRecordValues("postgresql", { meta: "{bad" }, columns)).toThrow("valid JSON");
    expect(validateRecordValues("postgresql", { email: "a@b.test", role: "admin", price: 123.45, meta: { ok: true } }, columns)).toEqual({
      email: "a@b.test",
      role: "admin",
      price: 123.45,
      meta: { ok: true },
    });
  });

  it("accepts exact BIGINT/DECIMAL text and rejects lossy or malformed numbers", () => {
    const columns = new Map<string, any>([
      ["big", { name: "big", type: "bigint", is_nullable: false }],
      ["ubig", { name: "ubig", type: "bigint", full_type: "bigint unsigned", is_nullable: false }],
      ["amount", { name: "amount", type: "decimal", is_nullable: false, numeric_precision: 18, numeric_scale: 2 }],
      ["ratio", { name: "ratio", type: "double", is_nullable: false }],
    ]);

    expect(validateRecordValues("mysql", { big: "9007199254740993", ubig: "18446744073709551615", amount: "1234567890123456.78" }, columns)).toEqual({
      big: "9007199254740993",
      ubig: "18446744073709551615",
      amount: "1234567890123456.78",
    });
    expect(validateRecordValues("postgresql", { big: 42, amount: 1.5 }, columns)).toEqual({ big: 42, amount: 1.5 });
    expect(() => validateRecordValues("mysql", { big: 9007199254740992 }, columns)).toThrow("integer");
    expect(() => validateRecordValues("mysql", { big: "12.5" }, columns)).toThrow("integer");
    expect(() => validateRecordValues("mysql", { big: "1e3" }, columns)).toThrow("integer");
    expect(() => validateRecordValues("mysql", { ubig: "-1" }, columns)).toThrow("unsigned");
    expect(() => validateRecordValues("mysql", { amount: "abc" }, columns)).toThrow("numeric");
    expect(() => validateRecordValues("mysql", { amount: "12345678901234567.8" }, columns)).toThrow("numeric precision");
    expect(() => validateRecordValues("mysql", { amount: "1.234" }, columns)).toThrow("numeric scale");
    expect(() => validateRecordValues("mysql", { ratio: "0.5" }, columns)).toThrow("numeric");
  });

  it("allows only 0 or 1 for boolean columns and normalizes PostgreSQL booleans", () => {
    const columns = new Map<string, any>([
      ["pg_flag", { name: "pg_flag", type: "boolean", is_nullable: false }],
      ["mysql_flag", { name: "mysql_flag", type: "tinyint", full_type: "tinyint(1)", is_nullable: false }],
    ]);

    expect(() => validateRecordValues("postgresql", { pg_flag: true }, columns)).toThrow("0 or 1");
    expect(() => validateRecordValues("mysql", { mysql_flag: 2 }, columns)).toThrow("0 or 1");
    expect(validateRecordValues("postgresql", { pg_flag: 1 }, columns)).toEqual({ pg_flag: true });
    expect(validateRecordValues("postgresql", { pg_flag: 0 }, columns)).toEqual({ pg_flag: false });
    expect(validateRecordValues("mysql", { mysql_flag: 1 }, columns)).toEqual({ mysql_flag: 1 });
  });

  it("rejects MySQL unsigned negatives and invalid date/time text", () => {
    const columns = new Map<string, any>([
      ["count", { name: "count", type: "int", full_type: "int unsigned", is_nullable: false }],
      ["published_on", { name: "published_on", type: "date", is_nullable: false }],
      ["starts_at", { name: "starts_at", type: "time", is_nullable: false }],
      ["created_at", { name: "created_at", type: "timestamp", is_nullable: false }],
    ]);

    expect(() => validateRecordValues("mysql", { count: -1 }, columns)).toThrow("unsigned");
    expect(() => validateRecordValues("mysql", { published_on: "26-07-2026" }, columns)).toThrow("YYYY-MM-DD");
    expect(() => validateRecordValues("mysql", { starts_at: "25:00" }, columns)).toThrow("HH:MM");
    expect(() => validateRecordValues("mysql", { created_at: "2026-07-26" }, columns)).toThrow("timestamp");
    expect(validateRecordValues("mysql", {
      count: 1,
      published_on: "2026-07-26",
      starts_at: "17:30:00",
      created_at: "2026-07-26 17:30:00",
    }, columns)).toEqual({
      count: 1,
      published_on: "2026-07-26",
      starts_at: "17:30:00",
      created_at: "2026-07-26 17:30:00",
    });
  });
});

describe("record mutations", () => {
  const columns = new Set(["id", "email"]);

  it("builds insert and delete statements with PostgreSQL placeholders", () => {
    expect(buildRecordInsert("postgresql", { email: "a@test.dev", id: 1 }, columns)).toEqual({
      sql: ' ("email", "id") VALUES ($1, $2)',
      params: ["a@test.dev", 1],
    });
    expect(buildRecordDelete("postgresql", { id: 1 }, columns)).toEqual({
      sql: ' WHERE "id" = $1',
      params: [1],
    });
  });
});

describe("fetchTableInfo", () => {
  it("casts PostgreSQL table-info parameters so pg can infer their type", async () => {
    let sql = "";
    let params: any[] = [];
    const client = {
      query: async (nextSql: string, nextParams: any[]) => {
        sql = nextSql;
        params = nextParams;
        return { rows: [{ data_size: "1", index_size: "2", total_size: "3" }] };
      },
    };

    await fetchTableInfo("postgresql", client, "unused", { table_schema: "public", table_name: "users" });

    expect(sql).toContain("$1::text");
    expect(sql).toContain("$2::text");
    expect(params).toEqual(["public", "users"]);
  });
});

describe("buildStructureStatements", () => {
  const table = {
    table_name: "posts",
    table_schema: "public",
    columns: [{ name: "user_id", type: "integer", full_type: "integer", is_nullable: false }],
    foreign_keys: [{ column: "user_id", ref_table: "users", ref_column: "id", constraint_name: "posts_user_id_fkey" }],
  };

  it("builds PostgreSQL structure edits with quoted identifiers", () => {
    expect(buildStructureStatements("postgresql", table, {
      tableName: "articles",
      columnName: "user_id",
      column: { name: "author_id", type: "bigint", is_nullable: true, column_default: null },
      foreignKey: { enabled: true, ref_table: "users", ref_column: "id" },
    })).toEqual([
      'ALTER TABLE "public"."posts" RENAME TO "articles"',
      'ALTER TABLE "public"."articles" RENAME COLUMN "user_id" TO "author_id"',
      'ALTER TABLE "public"."articles" ALTER COLUMN "author_id" DROP DEFAULT',
      'ALTER TABLE "public"."articles" ALTER COLUMN "author_id" TYPE bigint USING "author_id"::bigint',
      'ALTER TABLE "public"."articles" ALTER COLUMN "author_id" DROP NOT NULL',
      'ALTER TABLE "public"."articles" ALTER COLUMN "author_id" SET DEFAULT NULL',
      'ALTER TABLE "public"."articles" DROP CONSTRAINT IF EXISTS "posts_user_id_fkey"',
      'ALTER TABLE "public"."articles" ADD CONSTRAINT "fk_articles_author_id" FOREIGN KEY ("author_id") REFERENCES "users" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION',
    ]);
  });

  it("allows character length on compatible column types", () => {
    expect(buildStructureStatements("postgresql", table, {
      columnName: "user_id",
      column: { name: "user_id", type: "varchar(120)", is_nullable: true },
    })).toContain('ALTER TABLE "public"."posts" ALTER COLUMN "user_id" TYPE varchar(120) USING "user_id"::varchar(120)');
    expect(buildStructureStatements("postgresql", table, {
      columnName: "user_id",
      column: { name: "user_id", type: "numeric(10,2)", is_nullable: true },
    })).toContain('ALTER TABLE "public"."posts" ALTER COLUMN "user_id" TYPE numeric(10,2) USING "user_id"::numeric(10,2)');
    expect(buildStructureStatements("postgresql", table, {
      columnName: "user_id",
      column: { name: "user_id", type: "int2", is_nullable: true },
    })).toContain('ALTER TABLE "public"."posts" ALTER COLUMN "user_id" TYPE int2 USING "user_id"::int2');
    expect(() => buildStructureStatements("postgresql", table, {
      columnName: "user_id",
      column: { name: "user_id", type: "varchar(0)", is_nullable: true },
    })).toThrow("Invalid column length");
    expect(() => buildStructureStatements("postgresql", table, {
      columnName: "user_id",
      column: { name: "user_id", type: "integer(10)", is_nullable: true },
    })).toThrow("Invalid column type");
  });

  it("accepts driver-valid temporal precision and type names", () => {
    expect(buildStructureStatements("postgresql", {
      ...table,
      columns: [{ name: "updated_at", type: "timestamp without time zone", full_type: "timestamp(3) without time zone", is_nullable: false }],
      foreign_keys: [],
    }, {
      columnName: "updated_at",
      column: { name: "updated_at", type: "TIMESTAMP(3)", is_nullable: false, column_default: "CURRENT_TIMESTAMP" },
    })).toContain('ALTER TABLE "public"."posts" ALTER COLUMN "updated_at" TYPE TIMESTAMP(3) USING "updated_at"::TIMESTAMP(3)');
    expect(buildStructureStatements("mysql", { ...table, table_schema: undefined }, {
      columnName: "__new__",
      column: { name: "updated_at", type: "TIMESTAMP(6)", is_nullable: false, column_default: "CURRENT_TIMESTAMP" },
    })).toContain("ALTER TABLE `posts` ADD COLUMN `updated_at` TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)");
    expect(() => buildStructureStatements("postgresql", table, {
      columnName: "user_id",
      column: { name: "user_id", type: "TIMESTAMP(7)", is_nullable: true },
    })).toThrow("Invalid temporal precision");
  });

  it("builds create table statements", () => {
    expect(buildStructureStatements("postgresql", {}, {
      createTable: { name: "customers", column: { name: "id", type: "int8", is_nullable: false } },
    })).toEqual(['CREATE TABLE "customers" ("id" int8 NOT NULL)']);
    expect(buildStructureStatements("postgresql", {}, {
      createTable: { name: "customers", column: { name: "id", type: "bigserial", is_nullable: false } },
    })).toEqual(['CREATE TABLE "customers" ("id" bigserial NOT NULL, PRIMARY KEY ("id"))']);
    expect(buildStructureStatements("mysql", {}, {
      createTable: { name: "customers", column: { name: "amount", type: "decimal(10,2)", is_nullable: false } },
    })).toEqual(['CREATE TABLE `customers` (`amount` decimal(10,2) NOT NULL)']);
    expect(buildStructureStatements("mysql", {}, {
      createTable: { name: "customers", column: { name: "id", type: "bigint", is_nullable: false, extra: "AUTO_INCREMENT" } },
    })).toEqual(['CREATE TABLE `customers` (`id` bigint NOT NULL AUTO_INCREMENT, PRIMARY KEY (`id`))']);
    expect(buildStructureStatements("mysql", {}, {
      createTable: { name: "customers", column: { name: "name", type: "varchar", is_nullable: false } },
    })).toEqual(['CREATE TABLE `customers` (`name` varchar(255) NOT NULL)']);
    expect(buildCreateTableSql("postgresql", {
      table_name: "customers",
      table_schema: "public",
      comment: "Customer table",
      columns: [{ name: "id", type: "integer", is_nullable: false, is_pk: true }],
      checks: [{ name: "customers_id_positive", expression: "id > 0" }],
    })).toContain('COMMENT ON TABLE "public"."customers" IS \'Customer table\'');
  });

  it("builds safe table delete statements", () => {
    const schema = [{ table_name: "posts" }, { table_name: "comments" }];
    expect(buildStructureStatements("postgresql", {}, { deleteTables: ["posts"], cascade: true }, schema)).toEqual([
      'DROP TABLE "posts" CASCADE',
    ]);
    expect(buildStructureStatements("mysql", {}, { deleteTables: ["posts", "comments"], ignoreForeignKeys: true }, schema)).toEqual([
      "SET FOREIGN_KEY_CHECKS=0",
      "DROP TABLE `posts`",
      "DROP TABLE `comments`",
      "SET FOREIGN_KEY_CHECKS=1",
    ]);
    expect(() => buildStructureStatements("postgresql", {}, { deleteTables: ["posts;drop"] }, schema)).toThrow("Invalid table name");
  });

  it("builds truncate and clone table statements", () => {
    const schema = [{ table_name: "posts" }];
    expect(buildStructureStatements("postgresql", {}, { truncateTables: ["posts"], cascade: true }, schema)).toEqual([
      'TRUNCATE TABLE "posts" CASCADE',
    ]);
    expect(buildStructureStatements("mysql", {}, { truncateTables: ["posts"], ignoreForeignKeys: true }, schema)).toEqual([
      "SET FOREIGN_KEY_CHECKS=0",
      "TRUNCATE TABLE `posts`",
      "SET FOREIGN_KEY_CHECKS=1",
    ]);
    expect(buildStructureStatements("mysql", {}, { cloneTable: { source: "posts", target: "posts_copy", withData: true } }, schema)).toEqual([
      "CREATE TABLE `posts_copy` LIKE `posts`",
      "INSERT INTO `posts_copy` SELECT * FROM `posts`",
    ]);
  });

  it("rejects unsafe structure identifiers and column types", () => {
    expect(() => buildStructureStatements("postgresql", table, { tableName: "posts;drop" })).toThrow("Invalid table name");
    expect(() => buildStructureStatements("postgresql", table, {
      columnName: "user_id",
      column: { name: "user_id", type: "text;drop table users", is_nullable: true },
    })).toThrow("Invalid column type");
    expect(() => buildStructureStatements("postgresql", table, {
      columnName: "user_id",
      column: { name: "user_id", type: "longtext", is_nullable: true },
    })).toThrow("Invalid postgresql column type");
    expect(() => buildStructureStatements("mysql", { ...table, table_schema: undefined }, {
      columnName: "user_id",
      column: { name: "user_id", type: "uuid", is_nullable: true },
    })).toThrow("Invalid mysql column type");
    expect(() => buildStructureStatements("postgresql", table, {
      columnName: "user_id",
      column: { name: "user_id", type: "ulid", is_nullable: true },
    })).toThrow("Invalid postgresql column type");
    expect(() => buildStructureStatements("mysql", { ...table, table_schema: undefined }, {
      columnName: "user_id",
      column: { name: "user_id", type: "varchar(20) unsigned", is_nullable: true },
    })).toThrow("Invalid mysql column type modifier");
    expect(() => buildStructureStatements("mysql", { ...table, table_schema: undefined }, {
      columnName: "user_id",
      column: { name: "user_id", type: "set", is_nullable: true },
    })).toThrow("Enum values are required");
  });

  it("rejects foreign keys with incompatible column types", () => {
    const schema = [
      table,
      { table_name: "users", columns: [{ name: "id", type: "uuid", full_type: "uuid" }] },
    ];

    expect(() => buildStructureStatements("postgresql", table, {
      columnName: "user_id",
      column: { name: "user_id", type: "integer", is_nullable: false },
      foreignKey: { enabled: true, ref_table: "users", ref_column: "id" },
    }, schema)).toThrow("Foreign key column type must match");
  });

  it("rejects renaming parent tables used by child tables", () => {
    const users = { table_name: "users", columns: [{ name: "id", type: "integer", full_type: "integer" }] };
    const posts = { table_name: "posts", foreign_keys: [{ column: "user_id", ref_table: "users", ref_column: "id" }] };
    expect(() => buildStructureStatements("postgresql", users, { tableName: "accounts" }, [users, posts])).toThrow('Table "users" is referenced by child table "posts"');
    expect(() => buildStructureStatements("mysql", users, { tableName: "accounts" }, [users, posts])).toThrow('Table "users" is referenced by child table "posts"');
  });

  it("builds add-column edits with MySQL comment and extra metadata", () => {
    expect(buildStructureStatements("mysql", { ...table, table_schema: undefined }, {
      columnName: "__new__",
      column: { name: "name", type: "varchar", is_nullable: false, column_default: "", extra: "", comment: "person name" },
    })).toEqual([
      "ALTER TABLE `posts` ADD COLUMN `name` varchar(255) NOT NULL COMMENT 'person name'",
    ]);
    expect(buildStructureStatements("postgresql", table, {
      columnName: "__new__",
      column: { name: "role", type: "text", is_nullable: false, column_default: "'CURRENT_TIMESTAMP'" },
    })).toEqual([
      "ALTER TABLE \"public\".\"posts\" ADD COLUMN \"role\" text NOT NULL DEFAULT 'CURRENT_TIMESTAMP'",
    ]);
    expect(buildStructureStatements("mysql", { ...table, table_schema: undefined }, {
      columnName: "__new__",
      column: { name: "role", type: "text", is_nullable: false, column_default: "'member'" },
    })).toContain("ALTER TABLE `posts` ADD COLUMN `role` text NOT NULL DEFAULT ('member')");
  });

  it("builds enum value edits for MySQL and PostgreSQL", () => {
    expect(buildStructureStatements("mysql", { ...table, table_schema: undefined }, {
      columnName: "user_id",
      column: { name: "user_id", type: "enum", is_nullable: false, enum_values: ["admin", "user"] },
    })).toContain("ALTER TABLE `posts` MODIFY COLUMN `user_id` enum('admin','user') NOT NULL");
    expect(buildStructureStatements("postgresql", {
      ...table,
      columns: [{ name: "status", type: "post_status", full_type: "USER-DEFINED", is_nullable: false, enum_values: ["draft"] }],
    }, {
      columnName: "status",
      column: { name: "status", type: "post_status", is_nullable: false, enum_values: ["draft", "published"] },
    })).toContain('ALTER TYPE "post_status" ADD VALUE IF NOT EXISTS \'published\'');
    expect(removedEnumValues({ enum_values: ["draft", "published"] }, ["draft"])).toEqual(["published"]);
  });

  it("builds create and replace index statements", () => {
    const indexedTable = {
      ...table,
      indexes: [{ name: "posts_user_id_idx", is_unique: false, is_primary: false, column_name: "user_id", algorithm: "btree" }],
    };

    expect(buildIndexStatements("postgresql", indexedTable, {
      indexName: "posts_user_id_idx",
      index: { name: "posts_user_id_unique", columns: ["user_id"], is_unique: true, algorithm: "btree" },
    })).toEqual([
      'DROP INDEX "public"."posts_user_id_idx"',
      'CREATE UNIQUE INDEX "posts_user_id_unique" ON "public"."posts" USING btree ("user_id")',
    ]);
    expect(() => buildIndexStatements("postgresql", {
      ...indexedTable,
      indexes: [{ name: "posts_pkey", is_primary: true, column_name: "user_id" }],
    }, {
      indexName: "posts_pkey",
      index: { name: "posts_pkey", columns: ["user_id"], is_unique: true },
    })).toThrow("Invalid index name");
    expect(() => buildIndexStatements("postgresql", indexedTable, {
      indexName: "__new__",
      index: { name: "another_idx", columns: ["user_id"], is_unique: false, algorithm: "btree" },
    })).toThrow("Duplicate index definition");
  });

  it("renders PostgreSQL table SQL with indexes as separate statements", () => {
    expect(buildCreateTableSql("postgresql", {
      ...table,
      indexes: [{ name: "posts_user_id_idx", is_unique: false, is_primary: false, column_name: "user_id", algorithm: "btree" }],
    })).toContain('CREATE INDEX "posts_user_id_idx" ON "public"."posts" USING btree ("user_id");');
  });

  it("builds safe check constraint statements", () => {
    const checkedTable = { ...table, checks: [{ name: "posts_user_id_positive", expression: "user_id > 0" }] };
    expect(buildConstraintStatements("postgresql", checkedTable, {
      checkName: "posts_user_id_positive",
      check: { name: "posts_user_id_valid", expression: "user_id > 0" },
    })).toEqual([
      'ALTER TABLE "public"."posts" DROP CONSTRAINT IF EXISTS "posts_user_id_positive"',
      'ALTER TABLE "public"."posts" ADD CONSTRAINT "posts_user_id_valid" CHECK (user_id > 0)',
    ]);
    expect(buildConstraintStatements("mysql", { ...checkedTable, table_schema: undefined }, {
      deleteCheckName: "posts_user_id_positive",
    })).toEqual(['ALTER TABLE `posts` DROP CHECK `posts_user_id_positive`']);
    expect(() => buildConstraintStatements("postgresql", checkedTable, {
      check: { name: "unsafe", expression: "user_id > 0; DROP TABLE posts" },
    })).toThrow("Invalid check expression");
  });
});

describe("SQLite schema metadata", () => {
  it("includes defaults, foreign keys, and indexes for Structure view", async () => {
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    db.run(`
      CREATE TABLE users (id integer PRIMARY KEY);
      CREATE TABLE posts (
        id integer PRIMARY KEY,
        user_id integer NOT NULL REFERENCES users(id),
        title text DEFAULT 'draft'
      );
      CREATE UNIQUE INDEX posts_user_title_index ON posts(user_id, title);
    `);

    const schema = await sqliteConnector.fetchSchema(db, { type: "sqlite", database: "" });
    const posts = schema.find(table => table.table_name === "posts");

    expect(posts?.columns.find(column => column.name === "title")?.column_default).toBe("'draft'");
    expect(posts?.foreign_keys).toContainEqual(expect.objectContaining({
      column: "user_id",
      ref_table: "users",
      ref_column: "id",
    }));
    expect(posts?.indexes).toContainEqual(expect.objectContaining({
      name: "posts_user_title_index",
      is_unique: true,
      column_name: "user_id,title",
    }));

    db.close();
  });
});

describe("executeInTransaction", () => {
  const fakeClient = (failOn?: string) => {
    const calls: string[] = [];
    const run = async (sql: string) => {
      calls.push(sql);
      if (sql === failOn) throw new Error("row 2 failed");
      return { rows: [] };
    };
    return { calls, client: { query: run, execute: run } };
  };
  const statements = [
    { sql: "UPDATE t SET a = 1 WHERE id = 1", params: [] },
    { sql: "UPDATE t SET a = 2 WHERE id = 2", params: [] },
  ];

  it("commits every statement in one transaction", async () => {
    const pg = fakeClient();
    await executeInTransaction("postgresql", pg.client, statements);
    expect(pg.calls).toEqual(["BEGIN", ...statements.map(item => item.sql), "COMMIT"]);

    const mysql = fakeClient();
    await executeInTransaction("mysql", mysql.client, statements);
    expect(mysql.calls).toEqual(["START TRANSACTION", ...statements.map(item => item.sql), "COMMIT"]);
  });

  it("rolls back earlier rows when a later row fails and rethrows the original error", async () => {
    const pg = fakeClient(statements[1].sql);
    await expect(executeInTransaction("postgresql", pg.client, statements)).rejects.toThrow("row 2 failed");
    expect(pg.calls).toEqual(["BEGIN", statements[0].sql, statements[1].sql, "ROLLBACK"]);
  });
});

describe("PostgreSQL schema/table identity", () => {
  const column = (name: string, extra: Record<string, any> = {}) => ({ name, type: "integer", full_type: "integer", is_nullable: false, ...extra });
  const pgRows = [
    { table_name: "users", table_schema: "public", columns: [column("id", { is_pk: true })], foreign_keys: [] },
    { table_name: "users", table_schema: "tenant", columns: [column("id", { is_pk: true })], foreign_keys: [] },
    { table_name: "orders", table_schema: "tenant", columns: [column("id", { is_pk: true }), column("user_id")],
      foreign_keys: [{ column: "user_id", ref_schema: "tenant", ref_table: "users", ref_column: "id", constraint_name: "orders_user_fk" }] },
  ];
  const fetchSchema = () => postgresqlConnector.fetchSchema({ query: async () => ({ rows: pgRows }) }, {} as any);

  it("keys non-public tables as schema.table and qualifies FK targets", async () => {
    const schema = await fetchSchema();
    expect(schema.map(table => table.table_name)).toEqual(["users", "tenant.users", "tenant.orders"]);
    expect(schema.map(table => table.base_name)).toEqual(["users", "users", "orders"]);
    expect(schema[2].foreign_keys).toEqual([{ column: "user_id", ref_table: "tenant.users", ref_column: "id", constraint_name: "orders_user_fk" }]);
  });

  it("builds record SQL against the right schema", async () => {
    const [publicUsers, tenantUsers] = await fetchSchema();
    expect(tableSqlFor("postgresql", publicUsers)).toBe('"public"."users"');
    expect(tableSqlFor("postgresql", tenantUsers)).toBe('"tenant"."users"');
    expect(tableSqlFor("mysql", { table_name: "users", table_schema: "app" })).toBe("`users`");
  });

  it("keeps structure statements on the selected schema", async () => {
    const schema = await fetchSchema();
    const [, tenantUsers, tenantOrders] = schema;
    expect(buildStructureStatements("postgresql", {}, { deleteTables: ["tenant.users"] } as any, schema)).toEqual(['DROP TABLE "tenant"."users"']);
    expect(buildStructureStatements("postgresql", {}, { truncateTables: ["users"] } as any, schema)).toEqual(['TRUNCATE TABLE "public"."users"']);
    expect(buildStructureStatements("postgresql", {}, { cloneTable: { source: "tenant.users", target: "users_copy" } } as any, schema))
      .toEqual(['CREATE TABLE "tenant"."users_copy" (LIKE "tenant"."users" INCLUDING ALL)']);
    expect(() => buildStructureStatements("postgresql", {}, { cloneTable: { source: "tenant.orders", target: "users" } } as any, schema)).toThrow("already exists");
    expect(buildStructureStatements("postgresql", tenantUsers, { tableName: "tenant.users", tableComment: "x" } as any, schema))
      .toEqual(['COMMENT ON TABLE "tenant"."users" IS \'x\'']);
    expect(buildStructureStatements("postgresql", tenantOrders, { tableName: "tenant.purchases" } as any, schema))
      .toEqual(['ALTER TABLE "tenant"."orders" RENAME TO "purchases"']);
    expect(() => buildStructureStatements("postgresql", tenantUsers, { tableName: "accounts" } as any, schema)).toThrow("referenced by child table");
    expect(buildStructureStatements("postgresql", tenantOrders, {
      columnName: "user_id", column: column("user_id"),
      foreignKey: { enabled: true, ref_table: "tenant.users", ref_column: "id", constraint_name: "orders_user_fk2" },
    } as any, schema).at(-1)).toContain('REFERENCES "tenant"."users" ("id")');
  });
});

describe("stable record pages and parent search", () => {
  const allowed = new Set(["id", "tenant_id", "name", "score"]);

  it("orders by primary key by default and uses it as tie-breaker for non-unique sorts", () => {
    expect(buildRecordOrder("postgresql", undefined, allowed, ["id"])).toBe(' ORDER BY "id" ASC');
    expect(buildRecordOrder("mysql", { column: "score", direction: "desc" }, allowed, ["tenant_id", "id"])).toBe(" ORDER BY `score` DESC, `tenant_id` ASC, `id` ASC");
    expect(buildRecordOrder("postgresql", { column: "id", direction: "desc" }, allowed, ["id"])).toBe(' ORDER BY "id" DESC');
    expect(buildRecordOrder("postgresql", undefined, allowed, [])).toBe("");
    expect(() => buildRecordOrder("postgresql", { column: "nope", direction: "asc" }, allowed, ["id"])).toThrow("Invalid sort column");
  });

  it("searches any column as text with escaped wildcards", () => {
    expect(buildRecordWhere("postgresql", [], allowed, { value: "50%_off", columns: ["id", "name"] })).toEqual({
      sql: ' WHERE (CAST("id" AS TEXT) ILIKE $1 OR CAST("name" AS TEXT) ILIKE $2)',
      params: ["%50\\%\\_off%", "%50\\%\\_off%"],
    });
    expect(buildRecordWhere("mysql", [{ enabled: true, column: "score", operator: ">", value: "1" }], allowed, { value: "201", columns: ["id"] })).toEqual({
      sql: " WHERE `score` > ? AND (CAST(`id` AS CHAR) LIKE ?)",
      params: ["1", "%201%"],
    });
    expect(buildRecordWhere("postgresql", [], allowed, { value: "  " })).toEqual({ sql: "", params: [] });
    expect(() => buildRecordWhere("postgresql", [], allowed, { value: "x", columns: ["password"] })).toThrow("Invalid search column");
  });
});

describe("SQL DEFAULT resets", () => {
  const columns = new Map<string, any>([
    ["id", { name: "id", is_pk: true }],
    ["role", { name: "role", type: "text", is_nullable: false }],
    ["code", { name: "code", type: "text", is_generated: true }],
  ]);

  it("emits the DEFAULT keyword instead of a parameter, for both dialects", () => {
    const allowed = new Set(["id", "role", "name"]);
    expect(buildRecordUpdate("postgresql", { name: "A" }, { id: 7 }, allowed, ["role"])).toEqual({
      sql: ' SET "name" = $1, "role" = DEFAULT WHERE "id" = $2',
      params: ["A", 7],
    });
    expect(buildRecordUpdate("mysql", {}, { id: 7 }, allowed, ["role"])).toEqual({ sql: " SET `role` = DEFAULT WHERE `id` = ?", params: [7] });
    expect(() => buildRecordUpdate("mysql", {}, { id: 7 }, allowed, ["nope"])).toThrow("Invalid update column");
  });

  it("refuses DEFAULT for primary key, generated, unknown, or doubly-set columns", () => {
    expect(validateDefaultColumns(undefined, columns)).toEqual([]);
    expect(validateDefaultColumns(["role", "role"], columns)).toEqual(["role"]);
    expect(() => validateDefaultColumns(["id"], columns)).toThrow("Primary key");
    expect(() => validateDefaultColumns(["code"], columns)).toThrow("Generated column");
    expect(() => validateDefaultColumns(["missing"], columns)).toThrow("Invalid default column");
    expect(() => validateDefaultColumns(["role"], columns, { role: "x" })).toThrow("both a value and DEFAULT");
    expect(() => validateDefaultColumns("role", columns)).toThrow("list of column names");
  });
});
