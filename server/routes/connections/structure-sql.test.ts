import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const file = vi.hoisted(() => ({ path: "" }));
vi.mock("./catalogs.service.js", () => ({ findCatalogById: async () => ({ id: 1 }) }));
vi.mock("./middleware.js", () => ({ buildCatalogConnectionInfo: () => ({ type: "sqlite", database: file.path }) }));

import { getStructureSql } from "./structure-sql.controller.js";
import { validateImportSql } from "./structure.controller.js";

const dir = fs.mkdtempSync(join(tmpdir(), "erd-structure-"));
const table = "CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT UNIQUE, status TEXT)";
const indexes = [
  "CREATE UNIQUE INDEX active ON users (email) WHERE status = 'active'",
  "CREATE INDEX lower_status ON users (lower(status)) -- for the search",
  "CREATE INDEX plain ON users (status, email)",
];

beforeAll(async () => {
  file.path = join(dir, "shop.db");
  const db = new (await initSqlJs()).Database();
  for (const sql of [table, ...indexes, "CREATE TABLE posts (id INTEGER)", "CREATE INDEX posts_id ON posts (id)"]) db.run(sql);
  fs.writeFileSync(file.path, db.export());
  db.close();
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

it("gives the table SQL of SQLite with its indexes, each as its own statement", async () => {
  const res: any = { status: vi.fn(() => res), json: vi.fn() };
  await getStructureSql({ user: { id: "u1" }, params: { id: "1" }, body: { table: "users" } } as any, res);
  const { sql } = res.json.mock.calls[0][0];
  expect(validateImportSql("sqlite", sql)).toEqual([table, ...indexes]);
  expect(sql.trimEnd().endsWith(";")).toBe(true);
});
