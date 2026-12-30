import { beforeEach, describe, expect, it, vi } from "vitest";

const accounts = vi.hoisted(() => ({ findAccountById: vi.fn(), findFirstCatalog: vi.fn() }));
const registry = vi.hoisted(() => ({ testConnection: vi.fn(), getConnector: vi.fn() }));
vi.mock("./accounts.service.js", () => accounts);
vi.mock("../../lib/db-connectors/registry.js", () => registry);
vi.mock("../../lib/prisma.js", () => ({ prisma: null }));
vi.stubEnv("ERD_ENCRYPTION_KEY", "a-key-for-this-test-with-32-characters");

const { encrypt } = await import("../../lib/crypto.js");
const { testAccountConnection, testRawCredentials } = await import("./accounts.controller.js");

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
