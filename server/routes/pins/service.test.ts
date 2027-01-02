import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// The features of a Cloud Team plan, which no other workspace lacks.
const plan = vi.hoisted(() => ({ hasFeatures: true }));
vi.mock("../../lib/cloud-capability.js", () => ({ hasActiveCloudCapability: async () => plan.hasFeatures }));

// ERD-014.5 on a real SQLite database, as in Desktop, the CLI and Docker. Runs in `npm run test:sqlite`.
const originalEnv = { url: process.env.DATABASE_URL, variant: process.env.DB_VARIANT, install: process.env.ERD_INSTALL_MODE };
const tempDir = mkdtempSync(path.join(os.tmpdir(), "pins-"));
const databasePath = path.join(tempDir, "files.db");
process.env.DATABASE_URL = `file:${databasePath}`;
process.env.DB_VARIANT = "sqlite";
process.env.ERD_INSTALL_MODE = "desktop";

// The database of an older version: every table but the new one, with files in it.
const migration = readFileSync(path.resolve("prisma/migrations-sqlite/20270102090000_add_pinned_files/migration.sql"), "utf8");
const setup = new Database(databasePath);
setup.exec(readFileSync(path.resolve("scripts/schema.sql"), "utf8"));
setup.exec("DROP TABLE pinned_files");
setup.exec(`
  INSERT INTO users (id, email, name, password) VALUES ('ana', 'ana@example.test', 'Ana', 'x'), ('budi', 'budi@example.test', 'Budi', 'x');
  INSERT INTO projects (id, uid, name, user_id) VALUES (1, 'p1', 'Shop', 'ana'), (2, 'p2', 'Cashier', 'ana'), (3, 'p3', 'Private', 'budi');
  INSERT INTO notes (id, uid, title, user_id, project_id) VALUES (1, 'n1', 'Needs', 'ana', 1), (2, 'n2', 'Plans', 'ana', 2), (3, 'n3', 'Secret', 'budi', 3), (4, NULL, 'No uid', 'ana', NULL);
  INSERT INTO diagrams (id, uid, name, user_id, project_id, source_type) VALUES (1, 'd1', 'Shop schema', 'ana', 1, 'blank'), (2, 'd2', 'Live database', 'ana', 1, 'production_db');
  INSERT INTO flowcharts (id, uid, title, user_id, project_id) VALUES (1, 'f1', 'Checkout', 'ana', 1);
  INSERT INTO drawings (id, uid, title, user_id, project_id) VALUES (1, 'w1', 'Sketch', 'ana', 2);
  INSERT INTO db_clients (id, uid, name, user_id, project_id, updated_at) VALUES (1, 'c1', 'Shop database', 'ana', 1, CURRENT_TIMESTAMP);
`);
setup.exec(migration);
setup.exec(migration);
setup.close();

const { prisma } = await import("../../lib/prisma.js");
const { listPins, pinFile, unpinFile } = await import("./service.js");
const { countProjectFiles, listProjectFilePage } = await import("../projects/file-page.js");
const db = prisma as any;
const titles = async (user: string) => (await listPins(user)).map(pin => pin.title);

describe("pinned files (ERD-014.5)", () => {
  beforeAll(async () => { await db.$connect(); });
  beforeEach(async () => { await db.pinnedFile.deleteMany(); });
  afterAll(async () => {
    await db.$disconnect();
    for (const [key, value] of [["DATABASE_URL", originalEnv.url], ["DB_VARIANT", originalEnv.variant], ["ERD_INSTALL_MODE", originalEnv.install]] as const) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("keeps every type of file, of any Project, in the order in which they were pinned", async () => {
    for (const [type, file] of [["drawings", "w1"], ["notes", "n1"], ["erd", "d1"], ["flowchart", "f1"], ["db-client", "c1"]] as const) {
      expect(await pinFile(type, file, "ana")).toMatchObject({ type, uid: file });
      await new Promise(resolve => setTimeout(resolve, 2));
    }
    expect(await listPins("ana")).toEqual([
      { type: "drawings", id: 1, uid: "w1", title: "Sketch", userId: "ana", projectId: 2, projectName: "Cashier" },
      { type: "notes", id: 1, uid: "n1", title: "Needs", userId: "ana", projectId: 1, projectName: "Shop" },
      { type: "erd", id: 1, uid: "d1", title: "Shop schema", userId: "ana", projectId: 1, projectName: "Shop" },
      { type: "flowchart", id: 1, uid: "f1", title: "Checkout", userId: "ana", projectId: 1, projectName: "Shop" },
      { type: "db-client", id: 1, uid: "c1", title: "Shop database", userId: "ana", projectId: 1, projectName: "Shop" },
    ]);
  });

  it("pins a file once, also by its number, and a file without a uid", async () => {
    await pinFile("notes", "n1", "ana");
    await pinFile("notes", "1", "ana");
    await pinFile("notes", "4", "ana");
    expect((await listPins("ana")).map(pin => pin.uid)).toEqual(["n1", "4"]);
  });

  it("answers a file of someone else like a missing one and keeps the lists of two users apart", async () => {
    expect(await pinFile("notes", "n3", "ana")).toBeNull();
    expect(await pinFile("notes", "nothing", "ana")).toBeNull();
    expect(await pinFile("erd", "d2", "ana")).toBeNull();
    await pinFile("notes", "n1", "ana");
    await pinFile("notes", "n3", "budi");
    expect(await titles("ana")).toEqual(["Needs"]);
    expect(await titles("budi")).toEqual(["Secret"]);
    await unpinFile("notes", "n1", "budi");
    expect(await titles("ana")).toEqual(["Needs"]);
  });

  it("leaves out a file that the user lost since, without deleting the pin", async () => {
    await pinFile("notes", "n2", "ana");
    await db.note.update({ where: { id: 2 }, data: { userId: "budi" } });
    expect(await listPins("ana")).toEqual([]);
    await db.note.update({ where: { id: 2 }, data: { userId: "ana" } });
    expect(await titles("ana")).toEqual(["Plans"]);
  });

  it("hides a file in the Trash, or in a Project in the Trash, until it is restored", async () => {
    await pinFile("flowchart", "f1", "ana");
    await db.flowchart.update({ where: { id: 1 }, data: { isDeleted: true } });
    expect(await listPins("ana")).toEqual([]);
    expect(await pinFile("flowchart", "f1", "ana")).toBeNull();
    await db.flowchart.update({ where: { id: 1 }, data: { isDeleted: false } });
    await db.project.update({ where: { id: 1 }, data: { isDeleted: true } });
    expect(await listPins("ana")).toEqual([]);
    await db.project.update({ where: { id: 1 }, data: { isDeleted: false } });
    expect(await titles("ana")).toEqual(["Checkout"]);
  });

  it("loses the pin with the file, and the pins of a user with the user", async () => {
    await pinFile("drawings", "w1", "ana");
    await pinFile("notes", "n3", "budi");
    await db.drawing.delete({ where: { id: 1 } });
    expect(await db.pinnedFile.count()).toBe(1);
    await db.note.update({ where: { id: 3 }, data: { userId: null } });
    await db.project.update({ where: { id: 3 }, data: { userId: null } });
    await db.user.delete({ where: { id: "budi" } });
    expect(await db.pinnedFile.count()).toBe(0);
  });

  it("unpins, and says nothing about a file that was not pinned", async () => {
    await pinFile("notes", "n1", "ana");
    await unpinFile("notes", "n1", "ana");
    await unpinFile("notes", "n1", "ana");
    await unpinFile("db-client", "c1", "ana");
    expect(await listPins("ana")).toEqual([]);
  });

  it("lists a Project with the latest change first and counts the same files for the sidebar", async () => {
    const at = (day: number) => new Date(Date.UTC(2026, 11, day));
    await db.note.update({ where: { id: 1 }, data: { updatedAt: at(3) } });
    await db.diagram.update({ where: { id: 1 }, data: { updatedAt: null } });
    await db.flowchart.update({ where: { id: 1 }, data: { updatedAt: at(9) } });
    await db.dbClient.update({ where: { id: 1 }, data: { updatedAt: at(5) } });
    const page = await listProjectFilePage("ana", { projectId: "1", type: "all", limit: 10, offset: 0, includeDbClient: true });
    expect(page.data.map(row => row.uid)).toEqual(["f1", "c1", "n1", "d1"]);
    expect(await countProjectFiles("ana")).toMatchObject({ 1: { files: page.total, updatedAt: at(9) }, null: { files: 1 } });
  });

  it("lists and counts an ERD without a source, and not the hidden ERD of a database connection", async () => {
    await db.diagram.create({ data: { id: 9, uid: "d9", name: "Old schema", userId: "ana", projectId: 2, sourceType: null } });
    await db.diagram.create({ data: { id: 10, uid: "d10", name: "Live", userId: "ana", projectId: 2, sourceType: "production_db" } });
    const page = await listProjectFilePage("ana", { projectId: "2", type: "erd", limit: 10, offset: 0, includeDbClient: true });
    expect(page.data.map(row => row.uid)).toEqual(["d9"]);
    const files = Object.values(page.counts).reduce((sum, count) => sum + count, 0);
    expect(await countProjectFiles("ana")).toMatchObject({ 2: { files } });
  });

  it("has an empty list when the user may open no type of file", async () => {
    await pinFile("notes", "n1", "ana");
    process.env.ERD_INSTALL_MODE = "docker";
    plan.hasFeatures = false;
    try { expect(await listPins("ana")).toEqual([]); }
    finally { plan.hasFeatures = true; process.env.ERD_INSTALL_MODE = "desktop"; }
    expect(await titles("ana")).toEqual(["Needs"]);
  });

  it("knows no DB Client outside an installed app", async () => {
    await pinFile("db-client", "c1", "ana");
    process.env.ERD_INSTALL_MODE = "docker";
    try {
      expect(await listPins("ana")).toEqual([]);
      expect(await pinFile("db-client", "c1", "ana")).toBeNull();
    } finally { process.env.ERD_INSTALL_MODE = "desktop"; }
    expect(await titles("ana")).toEqual(["Shop database"]);
  });
});
