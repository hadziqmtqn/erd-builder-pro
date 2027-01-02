import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  userFindUnique: vi.fn(),
  diagramCount: vi.fn(),
  diagramCreate: vi.fn(),
  noteCount: vi.fn(),
  noteCreate: vi.fn(),
  transaction: vi.fn(),
  lockScope: vi.fn(),
  assertStorageAvailable: vi.fn(),
}));

vi.mock("./config.js", () => ({ isSsoAuthMode: () => true }));
vi.mock("./storage-usage.js", () => ({ assertStorageAvailable: mocks.assertStorageAvailable, lockScope: mocks.lockScope }));
vi.mock("./team-scope.js", () => ({
  currentTeamScope: () => ({ mode: "personal", teamId: null }),
  fileScopeWhere: (userId: string) => ({ userId, OR: [{ projectId: null }, { project: { userId, teamId: null } }] }),
}));
vi.mock("./prisma.js", () => ({
  prisma: {
    $transaction: mocks.transaction,
  },
}));

const { createPersonalFile, PersonalFileQuotaError } = await import("./personal-file-quota.js");

describe("Personal Cloud file quota", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.transaction.mockImplementation(async (callback: (db: any) => Promise<unknown>) => callback({
      user: { findUnique: mocks.userFindUnique },
      diagram: { count: mocks.diagramCount },
      note: { count: mocks.noteCount },
    }));
    mocks.userFindUnique.mockResolvedValue({ cloudPersonalEntitlement: null });
  });

  it("rejects the fourth Personal ERD file", async () => {
    mocks.diagramCount.mockResolvedValue(3);

    await expect(createPersonalFile("diagrams", "user-1", mocks.diagramCreate))
      .rejects.toBeInstanceOf(PersonalFileQuotaError);

    expect(mocks.diagramCreate).not.toHaveBeenCalled();
  });

  it("uses a Personal limit received from the Cloud entitlement", async () => {
    mocks.userFindUnique.mockResolvedValue({
      cloudPersonalEntitlement: JSON.stringify({
        revision: "a".repeat(64),
        capabilities: {},
        limits: { max_members: null, max_personal_files_per_feature: 5 },
      }),
    });
    mocks.diagramCount.mockResolvedValue(4);
    mocks.diagramCreate.mockResolvedValue({ id: 1 });

    await expect(createPersonalFile("diagrams", "user-1", mocks.diagramCreate)).resolves.toEqual({ id: 1 });
    expect(mocks.diagramCreate).toHaveBeenCalledWith(expect.anything());
  });

  it("uses the singular Prisma model for Notes", async () => {
    mocks.noteCount.mockResolvedValue(0);
    mocks.noteCreate.mockResolvedValue({ id: 1 });

    await expect(createPersonalFile("notes", "user-1", mocks.noteCreate)).resolves.toEqual({ id: 1 });
    expect(mocks.noteCreate).toHaveBeenCalledWith(expect.anything());
  });

  it("counts under the lock of the workspace and never runs a refused create again", async () => {
    const full = Object.assign(new Error("full"), { code: "STORAGE_QUOTA_EXCEEDED" });
    mocks.noteCount.mockResolvedValue(0);
    mocks.assertStorageAvailable.mockRejectedValueOnce(full);

    await expect(createPersonalFile("notes", "user-1", mocks.noteCreate)).rejects.toBe(full);

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ isolationLevel: "ReadCommitted" }));
    expect(mocks.lockScope).toHaveBeenCalledWith(expect.anything(), { type: "user", id: "user-1" });
    expect(mocks.lockScope.mock.invocationCallOrder[0]).toBeLessThan(mocks.noteCount.mock.invocationCallOrder[0]);
    expect(mocks.noteCreate).not.toHaveBeenCalled();
  });
});
