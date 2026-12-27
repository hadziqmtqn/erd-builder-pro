import pg from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { getConnector, registerConnector } from "../lib/db-connectors/registry.js";

vi.mock("../lib/prisma.js", () => ({ prisma: {
  user: { findMany: async () => [{ id: "u1", email: "admin@local.dev" }] },
  dbCatalog: { findFirst: async () => ({ databaseName: "app", account: { type: "postgresql" } }) },
} }));
const { registerTools } = await import("./tools.js");

const original = getConnector("postgresql");
const stored: Record<string, [number, string | null]> = {
  day: [1082, "2026-12-27"], seen: [1114, "2026-12-27 07:00:00.123456"], ratio: [701, "NaN"], total: [20, "9223372036854775807"], file: [17, "\\x00ff27"],
  options: [3802, '{"id": 12345678901234567890}'], tags: [1009, '{a,"b,c",NULL}'], docs: [3807, '{"{\\"id\\": 12345678901234567890}"}'], n: [23, "5"], none: [1082, null],
};
// Answers like pg: the text of the server goes through the type parsers of the query, or else through the usual ones.
const query = async (config: any) => {
  const types = config.types ?? pg.types;
  const row = () => Object.fromEntries(Object.entries(stored).map(([name, [oid, text]]) => [name, text === null ? null : types.getTypeParser(oid, "text")(text)]));
  return { fields: Object.keys(stored).map(name => ({ name })), rows: [row(), row(), row()] };
};

// A driver that builds a Date from a stored date moves it when the computer is not in UTC.
const timeZone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Asia/Jakarta";
  registerConnector("postgresql", { ...original, connect: async () => ({ client: { query }, release: () => {} }) } as any);
});
afterAll(() => {
  registerConnector("postgresql", original);
  if (timeZone === undefined) delete process.env.TZ; else process.env.TZ = timeZone;
});

it("gives an agent the values that the database holds (BUG-195)", async () => {
  const tools: Record<string, (input: object) => Promise<any>> = {};
  registerTools({ registerTool: (name: string, _config: object, run: any) => { tools[name] = run; } } as any);
  const { text } = (await tools.db_query_read_only({ catalog_id: 1, sql: "SELECT * FROM samples", max_rows: 2 })).content[0];
  const { columns, rows, truncated } = JSON.parse(text);
  expect(columns).toEqual(Object.keys(stored));
  expect(rows).toHaveLength(2);
  expect(truncated).toBe(true);
  expect(rows[0]).toMatchObject({ day: "2026-12-27", seen: "2026-12-27 07:00:00.123456", ratio: "NaN", total: "9223372036854775807", file: "\\x00ff27", tags: ["a", "b,c", null], n: 5, none: null });
  // JSON.parse rounds these numbers, so they are looked up in the text that the agent reads.
  expect(text).toContain('"options": {"id": 12345678901234567890}');
  expect(text).toContain('"docs": [{"id": 12345678901234567890}]');
});
