import { afterEach, describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({ getBackupRecord: vi.fn(), verifyRestoreFile: vi.fn(), performRestore: vi.fn() }));
vi.mock("../../lib/prisma.js", () => ({ prisma: { backup: { findFirst: async () => ({ filePath: "/b.sql.gz" }) } } }));
vi.mock("./service.js", () => service);
vi.stubEnv("DATABASE_URL", "postgresql://erd:secret@db.office.internal:5432/erd");
vi.stubEnv("SUPABASE_URL", "");
vi.stubEnv("VITE_SUPABASE_URL", "");

const { BackupError } = await import("../../lib/backup-error.js");
const { restore } = await import("./controller.js");

async function answer() {
  const sent: any[] = [];
  const res: any = { setHeader() {}, end() {}, status: () => res, json: (body: any) => sent.push(body), write: (line: string) => sent.push(JSON.parse(line)) };
  await restore({ user: { id: "u1" }, params: { id: "b1" } } as any, res);
  return sent.at(-1);
}
const connection = new Error("Can't reach database server at db.office.internal:5432 (postgresql://erd:secret@db.office.internal:5432/erd)");

describe("BUG-212 what the browser learns about a failed Restore", () => {
  afterEach(() => vi.resetAllMocks());

  it("shows a message written for the user, with the safety backup", async () => {
    service.getBackupRecord.mockResolvedValue({ filePath: "/b.sql.gz", status: "completed" });
    service.performRestore.mockRejectedValue(Object.assign(new BackupError("Restore failed. Nothing was changed."), { autoBackupId: "p1", autoBackupName: "PreRestore_1" }));
    expect(await answer()).toEqual({ type: "error", error: "Restore failed. Nothing was changed.", auto_backup_id: "p1", auto_backup_name: "PreRestore_1" });
  });

  it("shows one general message for any other error", async () => {
    service.getBackupRecord.mockRejectedValueOnce(connection);
    expect(await answer()).toEqual({ error: "Restore failed" });
    service.getBackupRecord.mockResolvedValue({ filePath: "/b.sql.gz", status: "completed" });
    service.performRestore.mockRejectedValue(connection);
    expect(await answer()).toEqual({ type: "error", error: "Restore failed" });
  });
});
