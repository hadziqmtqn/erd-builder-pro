import { beforeEach, describe, expect, it, vi } from "vitest";

const accounts = vi.hoisted(() => ({ findAccountById: vi.fn(), findFirstCatalog: vi.fn(), findAllCatalogsByAccountId: vi.fn() }));
const registry = vi.hoisted(() => ({ testConnection: vi.fn(), getConnector: vi.fn() }));
vi.mock("./accounts.service.js", () => accounts);
vi.mock("../../lib/db-connectors/registry.js", () => registry);
vi.mock("../../lib/prisma.js", () => ({ prisma: null }));
vi.mock("../../lib/logger.js", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.stubEnv("ERD_ENCRYPTION_KEY", "a-key-for-this-test-with-32-characters");

const { encrypt } = await import("../../lib/crypto.js");
const { createDatabase, listDatabases, testAccountConnection, testRawCredentials } = await import("./accounts.controller.js");

type Handler = typeof testRawCredentials;
async function answer(handler: Handler, body: Record<string, unknown>, params: Record<string, string> = {}) {
  let status = 200;
  let sent: any;
  const res: any = { status: (code: number) => { status = code; return res; }, json: (value: any) => { sent = value; } };
  await handler({ user: { id: "u1" }, params, body } as any, res);
  return { status, ...sent };
}

/** What the connector was asked to connect with. */
const asked = () => registry.testConnection.mock.calls.at(-1)?.[0];
const form = { type: "postgresql", host: "db.test", port: 5432, user: "app", password: "typed: secret" };
const saved = () => ({ id: 7, userId: "u1", ...form, password: encrypt("saved secret"), catalogs: [] });

describe("BUG-221 Test Connection", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    registry.testConnection.mockResolvedValue("OK");
    accounts.findFirstCatalog.mockResolvedValue(null);
  });

  it("uses the typed password as it was typed", async () => {
    expect(await answer(testRawCredentials, form)).toEqual({ status: 200, success: true, message: "Connection successful" });
    expect(asked()).toMatchObject({ host: "db.test", user: "app", password: "typed: secret", database: "postgres" });
  });

  it("passes on what the database says about a wrong password", async () => {
    registry.testConnection.mockResolvedValue('password authentication failed for user "app"');
    expect(await answer(testRawCredentials, form)).toMatchObject({ success: false, message: 'password authentication failed for user "app"' });
  });

  it("uses the saved password while an account is edited and none is typed", async () => {
    accounts.findAccountById.mockResolvedValue(saved());
    await answer(testRawCredentials, { ...form, host: "new.test", password: "", accountId: 7 });
    expect(accounts.findAccountById).toHaveBeenCalledWith(7, "u1");
    expect(asked()).toMatchObject({ host: "new.test", password: "saved secret" });
  });

  it("prefers a newly typed password, and none at all when the saved one is to be removed", async () => {
    accounts.findAccountById.mockResolvedValue(saved());
    await answer(testRawCredentials, { ...form, accountId: 7 });
    expect(asked().password).toBe("typed: secret");
    await answer(testRawCredentials, { ...form, password: null, accountId: 7 });
    expect(asked().password).toBeUndefined();
  });

  it("answers not found for an account of another user", async () => {
    accounts.findAccountById.mockResolvedValue(null);
    expect(await answer(testRawCredentials, { ...form, password: "", accountId: 8 })).toEqual({ status: 404, error: "Account not found" });
    expect(registry.testConnection).not.toHaveBeenCalled();
  });

  it("connects to a database that every MySQL user can open", async () => {
    await answer(testRawCredentials, { ...form, type: "mysql", port: 3306 });
    expect(asked().database).toBe("information_schema");
    accounts.findAccountById.mockResolvedValue({ ...saved(), type: "mysql" });
    await answer(testAccountConnection, {}, { id: "7" });
    expect(asked()).toMatchObject({ database: "information_schema", password: "saved secret" });
  });

  it("still tests a saved account with its first database, and SQLite with its file", async () => {
    accounts.findAccountById.mockResolvedValue(saved());
    accounts.findFirstCatalog.mockResolvedValue({ databaseName: "shop" });
    await answer(testAccountConnection, {}, { id: "7" });
    expect(asked()).toMatchObject({ database: "shop", password: "saved secret" });
    await answer(testRawCredentials, { type: "sqlite", host: "/data/shop.db", password: "" });
    expect(asked().database).toBe("/data/shop.db");
  });
});

describe("whose failure it is (ERD-014.10)", () => {
  const locked = new Error("Invalid `prisma.dbAccount.findFirst()` in /srv/app: database is locked");
  const handlers: [string, Handler, Record<string, unknown>, string][] = [
    ["test of a saved connection", testAccountConnection, {}, "Failed to test the connection"],
    ["test of an edited connection", testRawCredentials, { ...form, password: "", accountId: 7 }, "Failed to test the connection"],
    ["list of databases", listDatabases, {}, "Failed to list databases"],
    ["new database", createDatabase, { name: "crm" }, "Failed to create database"],
  ];
  beforeEach(() => {
    vi.resetAllMocks();
    accounts.findFirstCatalog.mockResolvedValue(null);
    accounts.findAllCatalogsByAccountId.mockResolvedValue([]);
  });

  it.each(handlers)("keeps what the app's own database said out of the %s", async (_name, handler, body, error) => {
    accounts.findAccountById.mockRejectedValue(locked);
    expect(await answer(handler, body, { id: "7" })).toEqual({ status: 500, error });
  });

  it("does so after the server has answered as well", async () => {
    accounts.findAccountById.mockResolvedValue({ ...saved(), type: "mysql" });
    accounts.findAllCatalogsByAccountId.mockRejectedValue(locked);
    registry.getConnector.mockReturnValue({ connect: async () => ({ client: { execute: async () => [[{ Database: "shop" }]] }, release: vi.fn() }) });
    expect(await answer(listDatabases, {}, { id: "7" })).toEqual({ status: 500, error: "Failed to list databases" });
  });

  it("names the reason when the chosen server failed", async () => {
    const refused = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
    accounts.findAccountById.mockResolvedValue(saved());
    registry.testConnection.mockRejectedValue(refused);
    registry.getConnector.mockReturnValue({ connect: async () => { throw refused; } });
    expect(await answer(testAccountConnection, {}, { id: "7" })).toEqual({ status: 200, success: false, reason: "unreachable", message: "connect ECONNREFUSED" });
    expect(await answer(listDatabases, {}, { id: "7" })).toMatchObject({ status: 500, reason: "unreachable", detail: "connect ECONNREFUSED" });
    expect(await answer(createDatabase, { name: "crm" }, { id: "7" })).toMatchObject({ status: 500, detail: "connect ECONNREFUSED" });
  });

  it("never sends an address with its password back", async () => {
    accounts.findAccountById.mockResolvedValue(saved());
    registry.getConnector.mockReturnValue({ connect: async () => { throw new Error("getaddrinfo ENOTFOUND //app:typed@db.test"); } });
    const sent = await answer(createDatabase, { name: "crm" }, { id: "7" });
    expect(sent).toEqual({ status: 500, error: "Failed to create database", detail: "getaddrinfo ENOTFOUND //***@db.test" });
  });

  it("creates a database once, and lists what is there", async () => {
    const execute = vi.fn().mockResolvedValueOnce([[]]).mockResolvedValueOnce([{}]).mockResolvedValueOnce([[{ SCHEMA_NAME: "crm" }]]).mockResolvedValueOnce([[{ Database: "crm" }, { Database: "shop" }]]);
    const release = vi.fn();
    accounts.findAccountById.mockResolvedValue({ ...saved(), type: "mysql" });
    accounts.findAllCatalogsByAccountId.mockResolvedValue([{ databaseName: "shop" }]);
    registry.getConnector.mockReturnValue({ connect: async () => ({ client: { execute }, release }) });
    expect(await answer(createDatabase, { name: "crm" }, { id: "7" })).toMatchObject({ status: 201, name: "crm" });
    expect((await answer(createDatabase, { name: "crm" }, { id: "7" })).status).toBe(409);
    expect((await answer(listDatabases, {}, { id: "7" })).databases).toEqual([{ name: "crm", isConnected: false }, { name: "shop", isConnected: true }]);
    expect(release).toHaveBeenCalledTimes(3);
  });
});
