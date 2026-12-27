import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sqliteConnector } from "./sqlite.js";

const dir = fs.mkdtempSync(join(tmpdir(), "erd-sqlite-"));
const info = { type: "sqlite" as const, database: join(dir, "shop.db") };

beforeAll(async () => {
  const db = new (await initSqlJs()).Database();
  db.run("CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL)");
  fs.writeFileSync(info.database, db.export());
  db.close();
});

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

it("rejects without stopping the server when the sql.js WASM is missing, then loads it on the next try (BUG-064)", async () => {
  const read = fs.readFileSync;
  const spy = vi.spyOn(fs, "readFileSync").mockImplementation(((path: any, ...rest: any[]) => {
    if (String(path).endsWith("sql-wasm.wasm")) throw Object.assign(new Error("ENOENT: sql-wasm.wasm"), { code: "ENOENT" });
    return (read as any)(path, ...rest);
  }) as typeof fs.readFileSync);
  await expect(sqliteConnector.test(info)).rejects.toThrow("ENOENT");
  spy.mockRestore();

  await expect(sqliteConnector.test(info)).resolves.toMatch(/^OK/);
  const conn = await sqliteConnector.connect(info);
  expect((await sqliteConnector.fetchSchema(conn.client, info)).map((t) => t.table_name)).toEqual(["customers"]);
  conn.release();
});

describe("BUG-192 keys of a SQLite database", () => {
  /** The primary key columns and foreign keys that the connector gives for each table made by `statements`. */
  async function readKeys(statements: string[]) {
    const db = new (await initSqlJs()).Database();
    for (const sql of statements) db.run(sql);
    const schema = await sqliteConnector.fetchSchema(db, info);
    db.close();
    return Object.fromEntries(schema.map(table => [table.table_name, {
      primaryKey: table.columns.filter(column => column.is_pk).map(column => column.name),
      foreignKeys: table.foreign_keys!.map(key => `${key.column} -> ${key.ref_table}.${key.ref_column}`).sort(),
    }]));
  }

  it("reads every column of a composite primary key", async () => {
    const keys = await readKeys([
      "CREATE TABLE order_lines (shop TEXT, no INTEGER, title TEXT, PRIMARY KEY (shop, no))",
      "CREATE TABLE swapped (x INTEGER, y INTEGER, PRIMARY KEY (y, x))",
      "CREATE TABLE slim (a INTEGER, b INTEGER, c INTEGER, d TEXT, PRIMARY KEY (c, a, b)) WITHOUT ROWID",
      "CREATE TABLE plain (v INTEGER)",
    ]);
    expect(Object.fromEntries(Object.entries(keys).map(([name, { primaryKey }]) => [name, primaryKey]))).toEqual({
      order_lines: ["shop", "no"], swapped: ["x", "y"], slim: ["a", "b", "c"], plain: [],
    });
  });

  it("points a foreign key without a column name to the primary key of its parent, in the order of that key", async () => {
    const keys = await readKeys([
      "CREATE TABLE stops (id INTEGER PRIMARY KEY, line INTEGER REFERENCES lines, code TEXT REFERENCES codes)",
      "CREATE TABLE lines (id INTEGER PRIMARY KEY)",
      "CREATE TABLE codes (note TEXT, code TEXT PRIMARY KEY)",
      "CREATE TABLE swapped (x INTEGER, y INTEGER, PRIMARY KEY (y, x))",
      "CREATE TABLE pairs (p INTEGER, q INTEGER, FOREIGN KEY (p, q) REFERENCES swapped)",
      "CREATE TABLE tree (id INTEGER PRIMARY KEY, parent INTEGER REFERENCES tree)",
    ]);
    expect(keys.stops.foreignKeys).toEqual(["code -> codes.code", "line -> lines.id"]);
    expect(keys.pairs.foreignKeys).toEqual(["p -> swapped.y", "q -> swapped.x"]);
    expect(keys.tree.foreignKeys).toEqual(["parent -> tree.id"]);
  });

  it("uses the names of the parent table when the foreign key writes them in another case", async () => {
    const keys = await readKeys([
      "CREATE TABLE lines (id INTEGER PRIMARY KEY)",
      "CREATE TABLE named (line INTEGER REFERENCES Lines(ID))",
      "CREATE TABLE bare (line INTEGER REFERENCES LINES)",
    ]);
    expect(keys.named.foreignKeys).toEqual(["line -> lines.id"]);
    expect(keys.bare.foreignKeys).toEqual(["line -> lines.id"]);
  });

  it("gives no column for a foreign key that SQLite itself cannot resolve", async () => {
    const keys = await readKeys([
      "CREATE TABLE plain (v INTEGER)",
      "CREATE TABLE pair (a INTEGER, b INTEGER, PRIMARY KEY (a, b))",
      "CREATE TABLE to_plain (v INTEGER REFERENCES plain)",
      "CREATE TABLE to_pair (v INTEGER REFERENCES pair)",
      "CREATE TABLE to_missing (v INTEGER REFERENCES missing)",
      "CREATE TABLE to_missing_column (v INTEGER REFERENCES Missing(Id))",
    ]);
    expect(keys.to_plain.foreignKeys).toEqual(["v -> plain."]);
    expect(keys.to_pair.foreignKeys).toEqual(["v -> pair."]);
    expect(keys.to_missing.foreignKeys).toEqual(["v -> missing."]);
    expect(keys.to_missing_column.foreignKeys).toEqual(["v -> Missing.Id"]);
  });
});
