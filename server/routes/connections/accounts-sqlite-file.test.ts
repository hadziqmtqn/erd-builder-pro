import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ account: null as any, catalogs: [] as any[] }));
vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    dbAccount: {
      findFirst: async () => ({ ...store.account, catalogs: store.catalogs.map(catalog => ({ ...catalog })) }),
      update: async ({ data: { catalogs, ...fields } }: any) => {
        Object.assign(store.account, fields);
        const move = catalogs?.updateMany;
        for (const catalog of store.catalogs) if (move?.where.id.in.includes(catalog.id)) Object.assign(catalog, move.data);
        return { ...store.account };
      },
    },
    dbCatalog: {
      findFirst: async ({ where }: any) => {
        const catalog = store.catalogs.find(item => where.id === undefined || item.id === where.id);
        return catalog && { ...catalog, account: { ...store.account } };
      },
    },
    dbClient: { create: async ({ data }: any) => ({ id: 1, ...data }) },
  },
}));
vi.mock("../../lib/security.js", () => ({ resolveNewFileProjectId: async () => 1 }));
vi.stubEnv("ERD_ENCRYPTION_KEY", "a-key-for-this-test-with-32-characters");

const { testAccountConnection, updateAccount } = await import("./accounts.controller.js");
const { fetchCatalogSchema, importSchema } = await import("./catalogs.controller.js");

const folder = mkdtempSync(join(tmpdir(), "bug-224-"));
const oneTable = join(folder, "one.sqlite");
const twoTables = join(folder, "two.sqlite");
const missing = join(folder, "missing.sqlite");

async function call(handler: typeof updateAccount, id: number, body: Record<string, unknown> = {}) {
  let sent: any;
  const res: any = { status: () => res, json: (value: any) => { sent = value; } };
  await handler({ user: { id: "u1" }, params: { id: String(id) }, body } as any, res);
  return sent;
}

/** An account and its databases, as catalog 11, 12 and so on. */
function saved(type: string, host: string, ...databases: string[]) {
  store.account = { id: 7, userId: "u1", name: "Shop", type, host, port: 0, user: "", password: null };
  store.catalogs = databases.map((databaseName, index) => ({ id: 11 + index, accountId: 7, databaseName, label: "Shop" }));
}
const databases = () => store.catalogs.map(catalog => catalog.databaseName);
const tablesOf = async (catalogId: number) => (await call(fetchCatalogSchema, catalogId)).schema?.length;

describe("BUG-224 file of an edited SQLite account", () => {
  beforeAll(async () => {
    const SQL = await initSqlJs();
    for (const [file, names] of [[oneTable, ["a"]], [twoTables, ["a", "b"]]] as const) {
      const db = new SQL.Database();
      for (const name of names) db.run(`CREATE TABLE ${name} (id INTEGER PRIMARY KEY)`);
      writeFileSync(file, db.export());
      db.close();
    }
  });
  beforeEach(() => saved("sqlite", oneTable, oneTable));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  it("makes DB Clients, imports and Test read the new file", async () => {
    expect(await tablesOf(11)).toBe(1);
    await call(updateAccount, 7, { type: "sqlite", host: ` ${twoTables} ` });
    expect(await tablesOf(11)).toBe(2);
    expect(store.account.host).toBe(twoTables);
    expect((await call(importSchema, 11, { name: "Shop", project_id: 1 })).tableCount).toBe(2);
    expect((await call(testAccountConnection, 7)).success).toBe(true);
    await call(updateAccount, 7, { host: missing });
    expect((await call(testAccountConnection, 7)).success).toBe(false);
  });

  it("repairs an account that was edited before this fix when it is saved again", async () => {
    saved("sqlite", twoTables, oneTable);
    await call(updateAccount, 7, { type: "sqlite", host: twoTables });
    expect(await tablesOf(11)).toBe(2);
  });

  it("keeps the file of an account from version 2.2, whose host is not a file, until a file is chosen", async () => {
    for (const host of ["localhost", ""]) {
      saved("sqlite", host, oneTable);
      await call(updateAccount, 7, { name: "Renamed", type: "sqlite", host });
      expect(databases()).toEqual([oneTable]);
      await call(updateAccount, 7, { type: "sqlite", host: twoTables });
      expect(databases()).toEqual([twoTables]);
    }
  });

  it("tells the app which databases moved, so that it drops what it read from the old file", async () => {
    expect((await call(updateAccount, 7, { host: twoTables })).movedCatalogIds).toEqual([11]);
    expect((await call(updateAccount, 7, { name: "Renamed", host: twoTables })).movedCatalogIds).toEqual([]);
  });

  it("moves nothing when the file stays the same or is not sent", async () => {
    await call(updateAccount, 7, { name: "Renamed", host: oneTable });
    for (const host of [undefined, "", "  "]) await call(updateAccount, 7, { name: "Renamed", host });
    expect(databases()).toEqual([oneTable]);
  });

  it("moves only the database with the old file when there are several", async () => {
    saved("sqlite", oneTable, oneTable, missing);
    await call(updateAccount, 7, { host: twoTables });
    expect(databases()).toEqual([twoTables, missing]);
    // Another database already has the new file: both read it.
    await call(updateAccount, 7, { host: missing });
    expect(databases()).toEqual([missing, missing]);
  });

  it("never changes the databases of a PostgreSQL or MySQL account", async () => {
    for (const type of ["postgresql", "mysql"]) {
      saved(type, "db.test", "db.test");
      await call(updateAccount, 7, { type, host: "new.test" });
      expect(databases()).toEqual(["db.test"]);
      expect(store.account.host).toBe("new.test");
    }
  });

  it("follows the type that the account gets", async () => {
    saved("postgresql", "db.test", "shop");
    await call(updateAccount, 7, { type: "sqlite", host: twoTables });
    expect(databases()).toEqual([twoTables]);
    await call(updateAccount, 7, { type: "postgresql", host: "db.test" });
    expect(databases()).toEqual([twoTables]);
  });
});
