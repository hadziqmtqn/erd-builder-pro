import { beforeEach, describe, expect, it, vi } from "vitest";

const accounts = vi.hoisted(() => ({ findAccountById: vi.fn(), updateAccount: vi.fn() }));
vi.mock("./accounts.service.js", () => accounts);
vi.mock("../../lib/prisma.js", () => ({ prisma: null }));
vi.stubEnv("ERD_ENCRYPTION_KEY", "a-key-for-this-test-with-32-characters");

const { decrypt, encrypt } = await import("../../lib/crypto.js");
const { updateAccount } = await import("./accounts.controller.js");

const saved = { id: 7, userId: "u1", name: "Office", type: "postgresql", host: "db.test", port: 5432, user: "app", password: encrypt("saved secret"), catalogs: [] };

/** Saves the form of the account and returns the stored row and the answer. */
async function save(body: Record<string, unknown>) {
  let sent: any;
  let stored: any = saved;
  accounts.findAccountById.mockResolvedValue(saved);
  accounts.updateAccount.mockImplementation(async (_id: string, data: object) => (stored = { ...saved, ...data }));
  const res: any = { status: () => res, json: (value: any) => { sent = value; } };
  await updateAccount({ user: { id: "u1" }, params: { id: "7" }, body } as any, res);
  return { stored, sent };
}

describe("BUG-222 password of an edited database account", () => {
  beforeEach(() => vi.resetAllMocks());

  it("keeps the saved password when none is typed", async () => {
    const { stored, sent } = await save({ ...saved, name: "Renamed", password: "" });
    expect(stored.name).toBe("Renamed");
    expect(decrypt(stored.password)).toBe("saved secret");
    expect(sent.password).toBe("***");
    expect(decrypt((await save({ name: "Renamed" })).stored.password)).toBe("saved secret");
  });

  it("replaces it with a newly typed one", async () => {
    expect(decrypt((await save({ password: "new secret" })).stored.password)).toBe("new secret");
  });

  it("removes it only when asked to", async () => {
    const { stored, sent } = await save({ password: null });
    expect(stored.password).toBeNull();
    expect(sent.password).toBeNull();
  });
});
