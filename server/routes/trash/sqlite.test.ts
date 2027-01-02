import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// ERD-014.22 on a real SQLite database, as in Desktop, the CLI and Docker. Runs in `npm run test:sqlite`.
const originalEnv = { url: process.env.DATABASE_URL, variant: process.env.DB_VARIANT, install: process.env.ERD_INSTALL_MODE };
const tempDir = mkdtempSync(path.join(os.tmpdir(), "trash-"));
const databasePath = path.join(tempDir, "files.db");
process.env.DATABASE_URL = `file:${databasePath}`;
process.env.DB_VARIANT = "sqlite";
process.env.ERD_INSTALL_MODE = "desktop";
const setup = new Database(databasePath);
setup.exec(readFileSync(path.resolve("scripts/schema.sql"), "utf8"));
setup.exec("INSERT INTO users (id, email, name, password) VALUES ('ana', 'ana@example.test', 'Ana', 'x'), ('budi', 'budi@example.test', 'Budi', 'x')");
setup.close();

const { prisma } = await import("../../lib/prisma.js");
const { softDeleteProject } = await import("../projects/service.js");
const { deleteItems, restoreItems, undoRestore } = await import("./actions.js");
const { listTrash } = await import("./list.js");
const db = prisma as any;
const earlier = new Date("2026-12-20T03:00:00.123Z");
const names = async () => (await listTrash("ana")).items.map((item) => [item.type, item.name, ...(item.files ?? []).map((file) => file.name)]);

describe("Trash on SQLite (ERD-014.22)", () => {
  beforeAll(async () => { await db.$connect(); });
  beforeEach(async () => {
    for (const table of ["dbClient", "note", "diagram", "project"]) await db[table].deleteMany();
    await db.project.create({ data: { id: 1, name: "Shop", userId: "ana" } });
    await db.note.create({ data: { id: 1, uid: "n1", title: "Plan", userId: "ana", projectId: 1 } });
    await db.note.create({ data: { id: 2, uid: "n2", title: "Old", userId: "ana", projectId: 1, isDeleted: true, deletedAt: earlier } });
    await db.note.create({ data: { id: 3, uid: "n3", title: "Of Budi", userId: "budi", isDeleted: true, deletedAt: earlier } });
    await db.diagram.create({ data: { id: 1, uid: "d1", name: "Live database", userId: "ana", projectId: 1, sourceType: "production_db", isDeleted: true, deletedAt: earlier } });
    await db.dbClient.create({ data: { id: 1, uid: "c1", name: "Warehouse", userId: "ana", projectId: 1, legacyDiagramId: 1 } });
  });
  afterAll(async () => {
    await db.$disconnect();
    for (const [key, value] of [["DATABASE_URL", originalEnv.url], ["DB_VARIANT", originalEnv.variant], ["ERD_INSTALL_MODE", originalEnv.install]] as const) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("keeps a DB Client with its Project, without the hidden ERD of its connection, and never purges", async () => {
    process.env.TRASH_RETENTION_DAYS = "30";
    await softDeleteProject(1, "ana");
    const list = await listTrash("ana");
    delete process.env.TRASH_RETENTION_DAYS;
    expect(await names()).toEqual([["project", "Shop", "Plan", "Warehouse"], ["notes", "Old"]]);
    expect(list.retentionDays).toBe(0);
    expect(list.items[0]).toMatchObject({ deletedForeverOn: null, deletedBy: null, allFileCount: 3 });
  });

  it("restores a Project with its DB Client, and Undo puts back the same items", async () => {
    await softDeleteProject(1, "ana");
    const before = await names();
    const { undo } = await restoreItems("ana", [{ type: "project", id: 1 }], false);
    expect(await names()).toEqual([["notes", "Old"]]);
    expect((await db.dbClient.findFirst()).isDeleted).toBe(false);
    expect(await undoRestore("budi", undo)).toBe(false);
    expect(await undoRestore("ana", undo)).toBe(true);
    expect(await names()).toEqual(before);
  });

  it("deletes a DB Client with only its own rows", async () => {
    await db.dbClient.update({ where: { id: 1 }, data: { isDeleted: true, deletedAt: earlier } });
    expect(await deleteItems("budi", [{ type: "db-client", id: 1 }])).toMatchObject({ deleted: [], failed: [{ reason: "not_found" }] });
    expect(await deleteItems("ana", [{ type: "db-client", id: 1 }])).toEqual({ deleted: [{ type: "db-client", id: 1 }], failed: [] });
    expect([await db.dbClient.count(), await db.diagram.count(), await db.note.count()]).toEqual([0, 0, 3]);
  });

  it("keeps a DB Client that is restored between the lookup and the delete", async () => {
    await db.dbClient.update({ where: { id: 1 }, data: { isDeleted: true, deletedAt: earlier } });
    const begin = db.$transaction.bind(db);
    const spy = vi.spyOn(db, "$transaction").mockImplementationOnce(async (...args: unknown[]) => {
      await db.dbClient.update({ where: { id: 1 }, data: { isDeleted: false, deletedAt: null } });
      return begin(...args);
    });
    const outcome = await deleteItems("ana", [{ type: "db-client", id: 1 }]);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    expect(outcome).toEqual({ deleted: [], failed: [{ type: "db-client", id: 1, reason: "not_found" }] });
    expect([await db.dbClient.count({ where: { isDeleted: false } }), await db.diagram.count()]).toEqual([1, 1]);
  });

  it("empties the Trash in Self-host too, and only that of the user", async () => {
    await softDeleteProject(1, "ana");
    const { deleted, failed } = await deleteItems("ana", (await listTrash("ana")).items.map(({ type, id }) => ({ type, id })));
    expect([deleted.length, failed]).toEqual([2, []]);
    expect((await db.note.findMany()).map((note: any) => note.title)).toEqual(["Of Budi"]);
    expect([await db.project.count(), await db.dbClient.count()]).toEqual([0, 0]);
  });
});
