import { describe, expect, it } from "vitest";
import { buildStructureStatements } from "./structure-helpers.js";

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
