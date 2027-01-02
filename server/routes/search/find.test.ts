import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  desktop: false, sso: false, capabilities: {} as Record<string, boolean>,
  tables: {} as Record<string, any[]>,
  asked: [] as { model: string; args: any }[],
}));
vi.mock("../../lib/prisma.js", () => ({
  prisma: new Proxy({}, {
    get: (_target, model: string) => ({
      findMany: async (args: any) => { mocks.asked.push({ model, args }); return (mocks.tables[model] ?? []).slice(0, args.take); },
      findUnique: async () => ({ status: "active", cloudEntitlement: "{}" }),
    }),
  }),
}));
vi.mock("../../lib/config.js", () => ({ isDesktopMode: () => mocks.desktop, isLocalPostgres: () => !mocks.desktop, isSsoAuthMode: () => mocks.sso }));
vi.mock("../../lib/cloud-entitlement.js", () => ({ parseCloudEntitlement: () => ({ capabilities: mocks.capabilities }) }));

import { findByName } from "./find.js";
import { runWithTeamScope } from "../../lib/team-scope.js";

const day = (n: number) => new Date(Date.UTC(2026, 11, n));
const note = (id: number, title: string, n = id) => ({ id, uid: `n${id}`, title, updatedAt: day(n), project: null });
const models = () => [...new Set(mocks.asked.map(({ model }) => model))].sort();
const conditions = (model: string) => mocks.asked.filter(asked => asked.model === model).map(({ args }) => args.where.AND[1]);

beforeEach(() => {
  mocks.desktop = false;
  mocks.sso = false;
  mocks.capabilities = {};
  mocks.tables = {};
  mocks.asked = [];
});

describe("findByName (ERD-014.14)", () => {
  it("lists the files that changed last without a query, and leaves the limit to the database", async () => {
    mocks.tables = { note: Array.from({ length: 30 }, (_, i) => note(i + 1, `Note ${i + 1}`, 30 - i)), diagram: [{ id: 1, uid: "d1", name: "Newest", updatedAt: day(31), project: { id: 4, uid: "p4", name: "Shop" } }] };
    const found = await findByName("user-1", "");
    expect(found).toHaveLength(10);
    expect(found[0]).toEqual({ id: 1, uid: "d1", type: "erd", name: "Newest", workspace: { id: 4, uid: "p4", name: "Shop" }, updatedAt: day(31) });
    expect(mocks.asked.every(({ args }) => args.take === 10 && args.orderBy[0].updatedAt === "desc")).toBe(true);
  });

  it("asks for a worse place in the name only while results are missing", async () => {
    mocks.tables = { note: Array.from({ length: 6 }, (_, i) => note(i + 1, `Order ${i + 1}`)) };
    await findByName("user-1", "ord", "notes");
    expect(conditions("note")).toHaveLength(3);

    mocks.asked = [];
    mocks.tables = { note: Array.from({ length: 20 }, (_, i) => note(i + 1, `Order ${i + 1}`)) };
    expect(await findByName("user-1", "ord", "notes")).toHaveLength(20);
    expect(conditions("note")).toEqual([{ title: { startsWith: "ord", mode: "insensitive" } }]);
  });

  it("takes the signs of a pattern in a query as they are", async () => {
    await findByName("user-1", "100%_\\", "notes");
    expect(conditions("note")[0]).toEqual({ title: { startsWith: "100\\%\\_\\\\", mode: "insensitive" } });
  });

  it("leaves out on SQLite what only fits because _ stands for any sign there", async () => {
    mocks.desktop = true;
    mocks.tables = { note: [note(1, "orderXitems", 9), note(2, "order_items", 2)] };
    expect((await findByName("user-1", "order_", "notes")).map(file => file.name)).toEqual(["order_items"]);
  });

  it("asks only for what the user may open in the Team of the request, outside the Trash", async () => {
    await runWithTeamScope({ mode: "team", teamId: "team-1" }, () => findByName("user-1", "o"));
    expect(models()).toEqual(["diagram", "drawing", "flowchart", "note", "project"]);
    for (const { model, args } of mocks.asked) {
      const scope = JSON.stringify(args.where.AND[0]);
      expect(scope).toContain("team-1");
      expect(scope).toContain('{"isDeleted":false}');
      if (model !== "project") expect(scope).toContain('{"project":{"isDeleted":false}}');
    }
  });

  it("leaves out the types that the Cloud plan of the Team does not include", async () => {
    mocks.sso = true;
    mocks.capabilities = { notes: true };
    await runWithTeamScope({ mode: "team", teamId: "team-1" }, () => findByName("user-1", "o"));
    expect(models()).toEqual(["note", "project"]);
    const { args } = mocks.asked.find(({ model }) => model === "project")!;
    expect(Object.keys(args.select._count.select)).toEqual(["notes"]);
  });

  it("knows DB Client files only on Desktop", async () => {
    expect(await findByName("user-1", "", "db-client")).toEqual([]);
    expect(models()).toEqual([]);
    mocks.desktop = true;
    await findByName("user-1", "", "db-client");
    expect(models()).toEqual(["dbClient"]);
  });

  it("gives Projects with the number of their files, and only when they are asked for", async () => {
    mocks.tables = { project: [{ id: 4, uid: "p4", name: "Shop", updatedAt: day(1), _count: { diagrams: 2, notes: 1 } }] };
    expect(await findByName("user-1", "")).toEqual([]);
    expect(await findByName("user-1", "sh", "workspace")).toEqual([{ id: 4, uid: "p4", name: "Shop", updatedAt: day(1), type: "workspace", fileCount: 3 }]);
  });
});
