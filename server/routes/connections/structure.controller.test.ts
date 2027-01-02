import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ sqlMode: "", asked: [] as string[], executed: [] as string[], rows: [] as object[] }));

vi.mock("../../lib/db-connectors/registry.js", () => ({
  getConnector: () => ({
    connect: async () => ({
      client: {
        query: async (sql: string) => { state.asked.push(sql); return [[{ sql_mode: state.sqlMode }]]; },
        execute: async (sql: string) => { state.executed.push(sql); return [state.rows]; },
      },
      release: () => {},
    }),
  }),
  fetchSchemaForClient: async () => [{ table_name: "posts", columns: [] }],
  invalidateSchemaCache: () => {},
}));
vi.mock("./catalogs.service.js", () => ({ findCatalogById: async () => ({ id: 1 }) }));
vi.mock("./middleware.js", () => ({ buildCatalogConnectionInfo: () => ({ type: "mysql", database: "app" }) }));

import { getStructureSql } from "./structure-sql.controller.js";
import { updateStructure, validateImportSql } from "./structure.controller.js";
import { buildCreateTableSql } from "./structure-helpers.js";

async function saveTableComment(tableComment: string) {
  const res: any = { status: vi.fn(() => res), json: vi.fn() };
  await updateStructure({ user: { id: "u1" }, params: { id: "1" }, body: { table: "posts", tableComment } } as any, res);
  expect(res.json).toHaveBeenCalledWith({ success: true });
  return state.executed;
}

describe("updateStructure on MySQL", () => {
  beforeEach(() => { state.asked = []; state.executed = []; });

  it("escapes backslashes the way the session reads them", async () => {
    state.sqlMode = "STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION";
    expect(await saveTableComment("C:\\new\\")).toEqual(["ALTER TABLE `posts` COMMENT = 'C:\\\\new\\\\'"]);
    expect(state.asked).toEqual(["SELECT @@SESSION.sql_mode AS sql_mode"]);
  });

  it("does not double backslashes when the server runs with NO_BACKSLASH_ESCAPES", async () => {
    state.sqlMode = "STRICT_TRANS_TABLES,NO_BACKSLASH_ESCAPES";
    expect(await saveTableComment("C:\\new\\")).toEqual(["ALTER TABLE `posts` COMMENT = 'C:\\new\\'"]);
  });
});

// A SQL export writes the rows of a table, or the next table, right after this text.
describe("the SQL text of a table", () => {
  it("ends with a semicolon on MySQL, which leaves it out of SHOW CREATE TABLE", async () => {
    const createTable = "CREATE TABLE `posts` (\n  `id` int NOT NULL,\n  PRIMARY KEY (`id`)\n) ENGINE=InnoDB COMMENT='a; b'";
    const insert = "INSERT INTO `posts` (`id`) VALUES (1)";
    state.rows = [{ Table: "posts", "Create Table": createTable }];
    const res: any = { status: vi.fn(() => res), json: vi.fn() };
    await getStructureSql({ user: { id: "u1" }, params: { id: "1" }, body: { table: "posts" } } as any, res);

    const { sql } = res.json.mock.calls[0][0];
    expect(sql).toBe(`${createTable};`);
    expect(validateImportSql("mysql", `${sql}\n${insert};\n\n\n${sql}\n`)).toEqual([createTable, insert, createTable]);
  });

  it("ends with a semicolon on PostgreSQL when the table has a comment, and can be imported", () => {
    const sql = buildCreateTableSql("postgresql", {
      table_name: "posts", table_schema: "public", comment: "Author's posts; public",
      columns: [{ name: "id", type: "integer", is_nullable: false, is_pk: true }],
    });
    const comment = `COMMENT ON TABLE "public"."posts" IS 'Author''s posts; public'`;
    const insert = 'INSERT INTO "posts" ("id") VALUES (1)';
    expect(sql.endsWith(`\n\n${comment};`)).toBe(true);
    expect(validateImportSql("postgresql", `${sql}\n${insert};\n`).slice(1)).toEqual([comment, insert]);
  });

  it("does not open Import SQL to other comments or to other databases", () => {
    const comment = "COMMENT ON TABLE posts IS 'x'";
    for (const type of ["mysql", "sqlite"] as const) expect(() => validateImportSql(type, comment)).toThrow("Only table import SQL is supported");
    for (const target of ["DATABASE app", "ROLE app", "FUNCTION posts()"]) {
      expect(() => validateImportSql("postgresql", `COMMENT ON ${target} IS 'x'`)).toThrow("Only table import SQL is supported");
    }
  });
});
