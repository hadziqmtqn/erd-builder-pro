import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ sqlMode: "", asked: [] as string[], executed: [] as string[] }));

vi.mock("../../lib/db-connectors/registry.js", () => ({
  getConnector: () => ({
    connect: async () => ({
      client: {
        query: async (sql: string) => { state.asked.push(sql); return [[{ sql_mode: state.sqlMode }]]; },
        execute: async (sql: string) => { state.executed.push(sql); return [[]]; },
      },
      release: () => {},
    }),
  }),
  fetchSchemaForClient: async () => [{ table_name: "posts", columns: [] }],
  invalidateSchemaCache: () => {},
}));
vi.mock("./catalogs.service.js", () => ({ findCatalogById: async () => ({ id: 1 }) }));
vi.mock("./middleware.js", () => ({ buildCatalogConnectionInfo: () => ({ type: "mysql", database: "app" }) }));

import { updateStructure } from "./structure.controller.js";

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
