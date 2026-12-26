import { describe, expect, it } from "vitest";
import { buildCreateTableSql, buildStructureStatements } from "./structure-helpers.js";

/** The statement that saves the MySQL column `a` with this `default_sql` while the panel left its default alone. */
function saveColumn(default_sql: string, type: string, column: object = {}) {
  const table = { table_name: "posts", columns: [{ name: "a", type: "text", full_type: "text", is_nullable: true, column_default: "x", default_sql }] };
  return buildStructureStatements("mysql", table, { columnName: "a", column: { name: "a", type, is_nullable: true, comment: "saved", ...column } });
}

describe("defaults of MySQL columns in structure statements", () => {
  it("writes a default back that was left alone", () => {
    expect(saveColumn("(uuid())", "varchar(36)")).toEqual(["ALTER TABLE `posts` MODIFY COLUMN `a` varchar(36) NULL DEFAULT (uuid()) COMMENT 'saved'"]);
    expect(saveColumn("''", "varchar(20)")).toEqual(["ALTER TABLE `posts` MODIFY COLUMN `a` varchar(20) NULL DEFAULT '' COMMENT 'saved'"]);
  });

  it("writes a value as an expression when the column becomes a type that takes nothing else", () => {
    expect(saveColumn("'x'", "longtext")[0]).toContain(" DEFAULT ('x') COMMENT");
    expect(saveColumn("(_utf8mb4'x')", "longtext")[0]).toContain(" DEFAULT (_utf8mb4'x') COMMENT");
  });

  it("writes the default from the panel when it changed", () => {
    expect(saveColumn("(uuid())", "varchar(36)", { column_default: "'x'" })[0]).toContain(" DEFAULT 'x' COMMENT");
    expect(saveColumn("(uuid())", "varchar(36)", { column_default: "" })[0]).toContain(" NULL COMMENT");
  });

  it("does not take the SQL of a default from the request", () => {
    expect(saveColumn("(uuid())", "varchar(36)", { default_sql: "(evil())" })[0]).toContain(" DEFAULT (uuid()) COMMENT");
    const added = buildStructureStatements("mysql", { table_name: "posts", columns: [] }, { columnName: "__new__", column: { name: "b", type: "text", default_sql: "(evil())" } as object });
    expect(added).toEqual(["ALTER TABLE `posts` ADD COLUMN `b` text NOT NULL"]);
  });
});

describe("defaults of PostgreSQL columns in structure statements", () => {
  const save = (existing: object, column: object) => buildStructureStatements("postgresql", { table_name: "posts", columns: [{ name: "a", type: "bigint", full_type: "bigint", is_nullable: false, ...existing }] }, {
    columnName: "a", column: { name: "a", type: "bigint", is_nullable: false, ...column },
  }).filter(sql => sql.includes("DEFAULT"));
  const serial = { column_default: "nextval('posts_a_seq'::regclass)", default_sql: "nextval('posts_a_seq'::regclass)" };

  it("leaves a default alone that is not in the request", () => {
    expect(save(serial, {})).toEqual([]);
    expect(save(serial, { default_sql: "evil()" })).toEqual([]);
  });

  it("writes the default from the panel when it changed", () => {
    expect(save(serial, { column_default: "5" })).toEqual(['ALTER TABLE "posts" ALTER COLUMN "a" DROP DEFAULT', 'ALTER TABLE "posts" ALTER COLUMN "a" SET DEFAULT 5']);
    expect(save(serial, { column_default: "" })).toEqual(['ALTER TABLE "posts" ALTER COLUMN "a" DROP DEFAULT']);
  });

  it("does not drop a default that the column does not have, because PostgreSQL refuses that for an identity column", () => {
    expect(save({ column_default: null }, { column_default: "" })).toEqual([]);
    expect(save({ column_default: null }, { column_default: "5" })).toEqual(['ALTER TABLE "posts" ALTER COLUMN "a" SET DEFAULT 5']);
  });

  it("writes defaults as SQL in the CREATE TABLE text", () => {
    const createTable = (type: string, column: object) => buildCreateTableSql(type, { table_name: "posts", columns: [{ name: "a", is_nullable: true, ...column }] });
    expect(createTable("postgresql", { type: "timestamp with time zone", column_default: "now()", default_sql: "now()" })).toContain('"a" timestamp with time zone DEFAULT now()\n');
    expect(createTable("mysql", { type: "text", column_default: "member", default_sql: "(_utf8mb4'member')" })).toContain("`a` text DEFAULT (_utf8mb4'member')\n");
    expect(createTable("mysql", { type: "int", column_default: null })).toContain("`a` int");
  });
});
