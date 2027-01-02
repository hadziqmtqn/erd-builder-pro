import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ create: vi.fn(), fetchSchema: vi.fn() }));
vi.mock("../../lib/prisma.js", () => ({ prisma: { dbClient: { create: db.create } } }));
vi.mock("../../lib/security.js", () => ({ resolveNewFileProjectId: async () => 4 }));
vi.mock("../../lib/logger.js", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("../../lib/db-connectors/registry.js", async original => ({ ...await original<object>(), fetchSchema: db.fetchSchema }));
vi.mock("./catalogs.service.js", () => ({ findCatalogById: async () => ({ id: 7, databaseName: "/data/stock.sqlite", account: { type: "sqlite", host: "/data/stock.sqlite" } }) }));

import { importSchema } from "./catalogs.controller.js";

async function answer() {
  const sent: { status: number; body?: any } = { status: 200 };
  const res: any = { status: (status: number) => { sent.status = status; return res; }, json: (body: any) => { sent.body = body; } };
  await importSchema({ user: { id: 1 }, params: { id: "7" }, body: { name: "Stock", project_id: "4" } } as any, res);
  return sent;
}

describe("why a DB Client was not made (ERD-014.10)", () => {
  beforeEach(() => { vi.resetAllMocks(); });

  it("names the database when its tables could not be read", async () => {
    db.fetchSchema.mockRejectedValue(Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" }));
    expect(await answer()).toMatchObject({ status: 500, body: { error: "Failed to import schema", reason: "missing-file", detail: "ENOENT: no such file" } });
    expect(db.create).not.toHaveBeenCalled();
  });

  it("does not blame it, or tell what was said, when the app could not store the file", async () => {
    db.fetchSchema.mockResolvedValue([]);
    db.create.mockRejectedValue(new Error("Invalid `prisma.dbClient.create()` in /srv/app: database is locked"));
    expect(await answer()).toEqual({ status: 500, body: { error: "Failed to create DB Client" } });
  });
});
