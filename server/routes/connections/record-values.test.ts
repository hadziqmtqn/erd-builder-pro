import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import initSqlJs from "sql.js";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getConnector, registerConnector } from "../../lib/db-connectors/registry.js";
import { insertStatement } from "../../../src/lib/db-row-export.js";

const state = vi.hoisted(() => ({ info: {} as any }));
vi.mock("./catalogs.service.js", () => ({ findCatalogById: async () => ({ id: 1 }) }));
vi.mock("./middleware.js", () => ({ buildCatalogConnectionInfo: () => state.info }));

const { deleteRecord, queryRecords, updateRecord } = await import("./records.controller.js");

/** Calls a controller and gives the body as the browser reads it, after JSON. */
async function call(controller: typeof queryRecords, body: object) {
  let answer: any;
  const res: any = { statusCode: 200, status(code: number) { this.statusCode = code; return this; }, json(value: unknown) { answer = JSON.parse(JSON.stringify(value)); } };
  await controller({ user: { id: "u1" }, params: { id: "1" }, body } as any, res);
  if (res.statusCode !== 200) throw new Error(answer.error);
  return answer;
}

// A driver that builds a Date from a stored date moves it when the computer is not in UTC.
const timeZone = process.env.TZ;
beforeAll(() => { process.env.TZ = "Asia/Jakarta"; });
afterAll(() => { if (timeZone === undefined) delete process.env.TZ; else process.env.TZ = timeZone; });

describe("BUG-193 values of a SQLite table", () => {
  const dir = fs.mkdtempSync(join(tmpdir(), "erd-values-"));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("gives every stored value back when its INSERT runs in an empty copy", async () => {
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    const table = "(id INTEGER PRIMARY KEY, whole INTEGER, plain, real REAL, seen DATETIME, note TEXT, file BLOB, double_id INTEGER GENERATED ALWAYS AS (id * 2) STORED)";
    db.run(`CREATE TABLE samples ${table}`);
    db.run(`INSERT INTO samples (id, whole, plain, real, seen, note, file) VALUES
      (1, 9007199254740993, 1.0, 0.1, '2026-12-27T07:00:00.123Z', 'it''s C:\\new', x'00FF27'),
      (2, -9223372036854775808, '007', 9e999, 1766793600000, '', x''),
      (3, 7, 7, -9e999, NULL, NULL, NULL)`);
    const stored = (name: string) => db.exec(`SELECT id, typeof(whole), quote(whole), typeof(plain), quote(plain), quote(real), typeof(seen), quote(seen), quote(note), typeof(file), quote(file), double_id FROM ${name} ORDER BY id`)[0].values;
    state.info = { type: "sqlite", database: join(dir, "values.db") };
    fs.writeFileSync(state.info.database, db.export());

    const { rows } = await call(queryRecords, { table: "samples", pageSize: 200 });
    db.run(`CREATE TABLE copy ${table}`);
    for (const row of rows) db.run(insertStatement("sqlite", '"copy"', ["id", "whole", "plain", "real", "seen", "note", "file"], row));

    expect(stored("copy")).toEqual(stored("samples"));
    db.close();
  });
});

describe("BUG-193 values of a PostgreSQL table", () => {
  const original = getConnector("postgresql");
  const calls: { sql: string; params: unknown[] }[] = [];
  const stored = { day: [1082, "2026-12-27"], seen: [1184, "2026-12-27 00:00:00.123456+00"], ratio: [701, "NaN"], total: [20, "9223372036854775807"], file: [17, "\\x00ff27"], options: [3802, '{"id": 12345678901234567890}'], tags: [1009, '{a,"b,c",NULL}'], scores: [1007, "{1,2}"], active: [16, "t"], n: [23, "5"] } as const;

  afterEach(() => { calls.length = 0; });
  afterAll(() => registerConnector("postgresql", original));
  beforeAll(() => {
    state.info = { type: "postgresql", database: "app" };
    // Answers like pg: the text of the server goes through the type parsers of the query, or else through the usual ones.
    const query = async (config: any, params: unknown[] = []) => {
      const { text, values = params, types = pg.types } = typeof config === "string" ? { text: config } as any : config;
      calls.push({ sql: text, params: values });
      if (!/^SELECT \*/.test(text)) return { rows: [{ total: 1 }], fields: [] };
      const columns = Object.entries(stored);
      return { fields: columns.map(([name, [dataTypeID]]) => ({ name, dataTypeID })), rows: [Object.fromEntries(columns.map(([name, [oid, value]]) => [name, types.getTypeParser(oid as any)(value)]))] };
    };
    registerConnector("postgresql", {
      connect: async () => ({ client: { query }, release: () => {} }),
      test: async () => "OK",
      fetchSchema: async () => [{
        table_name: "samples", table_schema: "public", base_name: "samples",
        columns: [
          { name: "day", type: "date", is_pk: true, is_nullable: false, sort_order: 1 },
          { name: "seen", type: "timestamp with time zone", is_pk: false, is_nullable: true, sort_order: 2 },
          { name: "options", type: "jsonb", is_pk: false, is_nullable: true, sort_order: 3 },
        ],
      }],
    });
  });

  it("writes the text of the database into the INSERT", async () => {
    const { rows, columns } = await call(queryRecords, { table: "samples" });
    expect(insertStatement("postgresql", '"samples"', columns, rows[0])).toBe(
      `INSERT INTO "samples" ("day", "seen", "ratio", "total", "file", "options", "tags", "scores", "active", "n") VALUES ('2026-12-27', '2026-12-27 00:00:00.123456+00', 'NaN', '9223372036854775807', '\\x00ff27', '{"id": 12345678901234567890}', '{a,"b,c",NULL}', '{1,2}', TRUE, 5);`,
    );
  });

  it("finds a row by its date, and saves JSON and a time with an offset as the user sees them", async () => {
    const { rows } = await call(queryRecords, { table: "samples" });
    calls.length = 0;
    await call(updateRecord, { table: "samples", key: { day: rows[0].day }, values: { seen: "2026-12-27 00:00:30.123456+00", options: '{"id": 12345678901234567891}' } });
    await call(deleteRecord, { table: "samples", key: { day: rows[0].day } });
    expect(calls.filter(({ sql }) => /^(UPDATE|DELETE)/.test(sql)).map(({ params }) => params)).toEqual([
      ["2026-12-27 00:00:30.123456+00", '{"id": 12345678901234567891}', "2026-12-27"],
      ["2026-12-27"],
    ]);
  });
});
