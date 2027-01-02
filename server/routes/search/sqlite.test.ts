import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// ERD-014.14: search on the database of Desktop, where LIKE takes _ and % as wildcards.
const originalDatabaseUrl = process.env.DATABASE_URL;
const tempDir = mkdtempSync(path.join(os.tmpdir(), "search-"));
const databasePath = path.join(tempDir, "files.db");
process.env.DATABASE_URL = `file:${databasePath}`;
process.env.DB_VARIANT = "sqlite";
const database = new Database(databasePath);
database.exec(readFileSync(path.resolve("scripts/schema.sql"), "utf8"));
database.close();

const { prisma } = await import("../../lib/prisma.js");
const { findByName } = await import("./find.js");
const db = prisma as any;
const USER = "search-user";
const names = async (query: string, type?: "notes" | "workspace") => (await findByName(USER, query, type)).map(({ name }) => name);

beforeAll(async () => {
  await db.user.create({ data: { id: USER, email: "search@example.test", password: "x" } });
  await db.user.create({ data: { id: "someone-else", email: "else@example.test", password: "x" } });
  const project = await db.project.create({ data: { name: "Order project", userId: USER } });
  const titles = ["order_items", "orderXitems", "100% done", "100 done", "reorder", "Big order", "Orders"];
  for (const [i, title] of titles.entries()) await db.note.create({ data: { uid: `n${i}`, title, userId: USER, projectId: project.id, updatedAt: new Date(Date.UTC(2026, 0, i + 1)) } });
  await db.note.create({ data: { uid: "theirs", title: "Order of someone else", userId: "someone-else" } });
  await db.note.createMany({ data: Array.from({ length: 3000 }, (_, i) => ({ uid: `x${i}`, title: `Xenon ${i}`, userId: USER, projectId: project.id, updatedAt: new Date(Date.UTC(2020, 0, 1, 0, i)) })) });
}, 30000);
afterAll(async () => {
  await db.$disconnect();
  rmSync(tempDir, { recursive: true, force: true });
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = originalDatabaseUrl;
});

describe("findByName on SQLite", () => {
  it("puts the best place in the name first, then the latest change", async () => {
    expect(await names("order", "notes")).toEqual(["Orders", "orderXitems", "order_items", "Big order", "reorder"]);
  });

  it.each([["order_", ["order_items"]], ["0%", ["100% done"]], ["%", ["100% done"]], ["zzz", []]])("finds %s as it is written", async (query, expected) => {
    expect(await names(query)).toEqual(expected);
  });

  // 60 newer names fit only because SQLite takes the sign as any letter.
  it.each([["budget_", "budget_2026"], ["cost%", "cost%total"], ["port", "Sales port"]])("finds an older name with %s behind many that only look like it", async (query, old) => {
    const project = await db.project.findFirst({ where: { userId: USER } });
    const almost = query === "port" ? (i: number) => `Report ${i}` : (i: number) => `${query.slice(0, -1)}-x${i}`;
    await db.note.create({ data: { uid: `${query}-old`, title: old, userId: USER, projectId: project.id, updatedAt: new Date(Date.UTC(2025, 0, 1)) } });
    await db.note.createMany({ data: Array.from({ length: 60 }, (_, i) => ({ uid: `${query}${i}`, title: almost(i), userId: USER, projectId: project.id, updatedAt: new Date(Date.UTC(2025, 1, 1, 0, i)) })) });
    expect((await names(query, "notes"))[0]).toBe(old);
    await db.note.deleteMany({ where: { uid: { startsWith: query } } });
  });

  it("counts the files of a Project", async () => {
    expect(await findByName(USER, "order p", "workspace")).toMatchObject([{ name: "Order project", type: "workspace", fileCount: 3007 }]);
  });

  it("gives a few of thousands", async () => {
    expect(await names("x")).toEqual([2999, 2998, 2997, 2996, 2995, 2994].map(i => `Xenon ${i}`));
  });
});
