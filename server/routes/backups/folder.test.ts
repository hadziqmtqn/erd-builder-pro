import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  let row: { backupFolder: string | null } | null = null;
  return {
    upsert: vi.fn(async (args: any) => { row = args.update; }),
    findUnique: async () => row,
    ensureBackupDir: vi.fn(async (_dir: string) => {}),
  };
});
vi.mock("../../lib/config.js", async importOriginal => ({ ...await importOriginal<typeof import("../../lib/config.js")>(), useLocalAuth: () => true }));
vi.mock("../../lib/prisma.js", () => ({ prisma: { userPreference: { upsert: mocks.upsert, findUnique: mocks.findUnique } } }));
vi.mock("../../lib/local-backup.js", () => ({
  ensureBackupDir: mocks.ensureBackupDir,
  getBackupDirForUser: async () => "effective",
  getDefaultBackupDir: () => "default",
}));
vi.mock("fs/promises", async importOriginal => ({ ...await importOriginal<typeof import("fs/promises")>(), stat: async () => ({}) }));

const { getFolder, updateFolder } = await import("./service.js");

const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
const runOn = (value: NodeJS.Platform) => Object.defineProperty(process, "platform", { ...platform, value });
/** The folder that is stored and created, or the reason it is refused. */
async function stored(folder: string) {
  const result = await updateFolder("user-1", folder);
  expect(mocks.ensureBackupDir).toHaveBeenCalledWith(result.custom_folder);
  expect(mocks.upsert.mock.calls[0][0].update).toEqual({ backupFolder: result.custom_folder });
  return result.custom_folder;
}

beforeEach(() => { vi.spyOn(os, "homedir").mockReturnValue("/home/saya"); });
afterEach(() => {
  Object.defineProperty(process, "platform", platform);
  vi.restoreAllMocks();
  mocks.upsert.mockClear();
  mocks.ensureBackupDir.mockClear();
});

const REFUSED = ["`id`", "$HOME", "a;b", "a<b", "a>b", "a|b", "a&b", 'a"b', "a\nb", "a\0b"];

describe("BUG-214 backup folder", () => {
  it.each([
    ["C:\\Backup", "C:\\Backup"],
    ["C:\\Users\\Budi Santoso\\Cadangan ERD\\", "C:\\Users\\Budi Santoso\\Cadangan ERD\\"],
    ["D:/Backup/erd", "D:\\Backup\\erd"],
    ["\\\\nas\\backup\\erd", "\\\\nas\\backup\\erd"],
  ])("takes %s on Windows", async (folder, expected) => {
    runOn("win32");
    expect(await stored(folder)).toBe(expected);
  });

  it("puts a relative folder in the home folder", async () => {
    expect(await stored("Cadangan/erd")).toBe(path.resolve("/home/saya", "Cadangan/erd"));
    mocks.upsert.mockClear();
    runOn("win32");
    vi.mocked(os.homedir).mockReturnValue("C:\\Users\\saya");
    expect(await stored("Cadangan\\erd")).toBe("C:\\Users\\saya\\Cadangan\\erd");
  });

  it.each(["/home/saya/Cadangan ERD", "/Users/budi/O'Neil"])("still takes %s on Linux and macOS", async folder => {
    runOn("linux");
    expect(await stored(folder)).toBe(folder);
  });

  // The page replaces its settings with the answer: without supports_local_folder the Settings tab went empty.
  it.each(["/home/saya/Cadangan", null])("answers a change to %s with the same settings as a new load", async folder => {
    runOn("linux");
    const answer = await updateFolder("user-1", folder);
    expect(answer).toEqual({ supports_local_folder: true, custom_folder: folder, default_folder: "default", effective_folder: "effective" });
    expect(answer).toEqual(await getFolder("user-1"));
  });

  it.each([
    ...REFUSED.map(part => ["linux", `/backup/${part}`] as const),
    ["linux", "/backup/a\\b"] as const,
    ...REFUSED.map(part => ["win32", `C:\\backup\\${part}`] as const),
    ["win32", "C:\\backup\\%TEMP%"] as const,
  ])("refuses a path with such a character on %s: %j", async (os, folder) => {
    runOn(os);
    await expect(updateFolder("user-1", folder)).rejects.toThrow("Folder path contains invalid characters");
    expect(mocks.ensureBackupDir).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
});
