import Database from "better-sqlite3";
import { fork, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// BUG-213: Restore and Import Database on SQLite while another program, such as `erdbpro mcp`, has the database open.
const home = mkdtempSync(path.join(os.tmpdir(), "erd-sqlite-restore-"));
const databasePath = path.join(home, "data.db");
const folder = path.join(home, "ERD Builder Pro");
const schema = readFileSync(path.resolve("scripts/schema.sql"), "utf8");
vi.stubEnv("HOME", home);
vi.stubEnv("USERPROFILE", home);
vi.stubEnv("ERD_INSTALL_MODE", "desktop");
vi.stubEnv("DB_VARIANT", "sqlite");
vi.stubEnv("DATABASE_URL", `file:${databasePath}`);
const database = new Database(databasePath);
database.pragma("journal_mode = WAL");
database.exec(schema);
database.close();

const { prisma: client } = await import("./prisma.js");
const prisma = client!;
const { restoreLocalBackup, createLocalBackup } = await import("./local-backup.js");
const { performImportedSqliteRestore, listBackups } = await import("../routes/backups/service.js");

const USER = "u1";
const EMAIL = "admin@local.dev";
/** Runs on its own connection, as a program outside the server does. */
function sql<T>(run: (db: Database.Database) => T, file = databasePath): T {
  const db = new Database(file);
  try { return run(db); } finally { db.close(); }
}
/** SQLite changes the mode only while no other connection is open. */
async function useJournal(mode: string) {
  await prisma.$disconnect();
  sql((db) => db.pragma(`journal_mode = ${mode}`));
}
const integrity = () => sql((db) => db.pragma("integrity_check", { simple: true }));
const count = async (text: string) => prisma.note.count({ where: { content: { startsWith: text } } });

/** Another program with the database open. It answers in the same connection, before and after the Restore. */
const PROGRAM = `
  const db = new (require("better-sqlite3"))(process.argv[2]);
  const run = {
    count: (text) => db.prepare("SELECT count(*) FROM notes WHERE content LIKE ?").pluck().get(text + "%"),
    write: (title) => db.prepare("INSERT INTO notes (title, content, user_id) VALUES (?, 'by the other program', 'u1')").run(title).changes,
    lock: (ms) => { db.exec("BEGIN IMMEDIATE"); if (ms) setTimeout(() => db.exec("COMMIT"), ms); },
  };
  process.on("message", ([name, value]) => { try { process.send({ value: run[name](value) }); } catch (error) { process.send({ value: error.message }); } });
  process.send({ value: "ready" });
`;
let program: ChildProcess | undefined;
const answer = () => new Promise<any>((resolve) => program!.once("message", (message: any) => resolve(message.value)));
const ask = (name: "count" | "write" | "lock", value: unknown) => { const reply = answer(); program!.send([name, value]); return reply; };
async function openInAnotherProgram() {
  // Inside the project, so that it finds the same better-sqlite3.
  const file = path.resolve("node_modules", `.other-program-${process.pid}.cjs`);
  writeFileSync(file, PROGRAM);
  program = fork(file, [databasePath], { execArgv: [] });
  await answer();
  rmSync(file);
}

async function addNotes(count: number, text: string) {
  await prisma.note.createMany({ data: Array.from({ length: count }, (_, i) => ({ title: `${text} ${i}`, content: `${text} ${"x".repeat(1500)}`, userId: USER })) });
}
async function backUp(id: string) {
  await prisma.backup.create({ data: { id, userId: USER, name: id, status: "pending" } });
  const { filePath, fileSize } = await createLocalBackup(id, USER);
  await prisma.backup.update({ where: { id }, data: { filePath, fileSize, status: "completed", destinations: "local" } });
  return filePath;
}
/** Many changes after the backup, so that part of them is in the database file and part only in the -wal file. */
function changeMuch() {
  sql((db) => {
    for (let round = 0; round < 40; round++) db.transaction(() => {
      db.prepare("DELETE FROM notes WHERE id % 40 = ?").run(round);
      for (let i = 0; i < 30; i++) db.prepare("INSERT INTO notes (title, content, user_id) VALUES (?, ?, 'u1')").run(`After ${round}-${i}`, `After ${"z".repeat(500 + (i * 131) % 4000)}`);
    })();
  });
}
const list = async (userId = USER) => (await listBackups(userId, 50, 0)).data!;
const failure = (restore: Promise<unknown>) => restore.then(() => { throw new Error("Restore reported success"); }, (error: Error) => error.message);

beforeEach(async () => {
  sql((db) => { for (const table of ["notes", "diagrams", "drawings", "flowcharts", "backups", "users"]) db.exec(`DELETE FROM ${table}`); });
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder);
  await prisma.user.create({ data: { id: USER, email: EMAIL, name: "Admin", password: "x" } });
});
afterEach(async () => {
  if (!program) return;
  const closed = new Promise((resolve) => program!.once("exit", resolve));
  program.kill();
  await closed;
  program = undefined;
  await useJournal("WAL");
});
afterAll(async () => {
  await prisma.$disconnect();
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

describe("BUG-213 Restore while another program has the database open", () => {
  it.each([
    ["a small database", "WAL", 30],
    ["a database of several MB", "WAL", 1500],
    ["a database without WAL, as in the CLI", "DELETE", 300],
  ])("brings %s back for both", async (_name, mode, notes) => {
    await useJournal(mode);
    await addNotes(notes, "Before");
    const file = await backUp("first");
    await openInAnotherProgram();
    expect(await ask("count", "Before")).toBe(notes);
    changeMuch();

    await restoreLocalBackup(file, USER, undefined, "first");
    expect(integrity()).toBe("ok");
    expect([await count("Before"), await count("After")]).toEqual([notes, 0]);
    expect([await ask("count", "Before"), await ask("count", "After")]).toEqual([notes, 0]);
    expect(await ask("write", "Later")).toBe(1);
    expect(await prisma.note.count({ where: { title: "Later" } })).toBe(1);
    expect(sql((db) => db.pragma("journal_mode", { simple: true }))).toBe(mode.toLowerCase());
  }, 30_000);

  it("waits for a change that the other program is still saving", async () => {
    await addNotes(3, "Before");
    const file = await backUp("first");
    await addNotes(2, "After");
    await openInAnotherProgram();
    await ask("lock", 700);
    await restoreLocalBackup(file, USER, undefined, "first");
    expect([await count("Before"), await count("After")]).toEqual([3, 0]);
  });

  it("gives up and changes nothing when the other program never lets go", async () => {
    const { restoreSqlite, unpackSqliteBackup } = await import("./sqlite-backup.js");
    await addNotes(3, "Before");
    const file = await backUp("first");
    await addNotes(2, "After");
    await openInAnotherProgram();
    await ask("lock", 0);
    const copy = path.join(home, "copy");
    await unpackSqliteBackup(file, copy);
    expect(await failure(restoreSqlite(copy, 500))).toMatch(/Another program is using the database/);
    expect([await count("Before"), await count("After")]).toEqual([3, 2]);
    expect(integrity()).toBe("ok");
  });
});

describe("BUG-213 what a Restore leaves behind", () => {
  it("lists the safety backup, which can be restored, and the restored backup with its size", async () => {
    await addNotes(2, "Before");
    const file = await backUp("first");
    await addNotes(3, "After");
    const { autoBackupId, autoBackupName } = await restoreLocalBackup(file, USER, undefined, "first");
    const entries = await list();
    expect(entries.map((entry) => entry.id).sort()).toEqual([autoBackupId, "first"].sort());
    for (const entry of entries) {
      expect(entry).toMatchObject({ status: "completed", destinations: "local", fileSize: expect.any(Number) });
      expect(existsSync(entry.filePath!)).toBe(true);
    }
    // Only the two backups: no unpacked copy, and nothing that SQLite kept beside it.
    expect(readdirSync(folder).filter((name) => !/^backup_[\w-]+\.sql\.gz$/.test(name))).toEqual([]);
    expect(readdirSync(folder)).toHaveLength(2);

    const safety = entries.find((entry) => entry.id === autoBackupId)!;
    expect(safety.name).toBe(autoBackupName);
    await restoreLocalBackup(safety.filePath!, USER, undefined, autoBackupId);
    expect([await count("Before"), await count("After")]).toEqual([2, 3]);
    expect((await list()).map((entry) => entry.status)).toEqual(["completed", "completed", "completed"]);
  });

  it("leaves no unfinished entry when the file of a safety backup is imported", async () => {
    const { autoBackupId } = await restoreLocalBackup(await backUp("first"), USER, undefined, "first");
    const file = (await list()).find((entry) => entry.id === autoBackupId)!.filePath!;
    await performImportedSqliteRestore(readFileSync(file), USER, () => {});
    expect((await list()).map((entry) => entry.status)).toEqual(["completed", "completed", "completed"]);
  });

  it("keeps the list for the user of a database from another installation, and adds its backups that are on this disk", async () => {
    await backUp("mine");
    const here = path.join(folder, "backup_theirs_1.sql.gz");
    writeFileSync(here, "");
    writeFileSync(path.join(folder, "letter.txt"), "");
    const other = path.join(home, "other.db");
    sql((db) => {
      db.exec(schema);
      db.exec(`INSERT INTO users (id, email, password) VALUES ('u2', '${EMAIL}', 'x')`);
      const add = db.prepare("INSERT INTO backups (id, user_id, name, status, file_path) VALUES (?, 'u2', ?, ?, ?)");
      add.run("theirs", "Theirs", "completed", here);
      add.run("gone", "Gone", "completed", path.join(folder, "backup_gone_1.sql.gz"));
      add.run("letter", "Letter", "completed", path.join(folder, "letter.txt"));
      add.run("unfinished", "Unfinished", "pending", null);
    }, other);
    const { autoBackupId } = await performImportedSqliteRestore(readFileSync(other), USER, () => {});
    rmSync(other);
    expect((await list("u2")).map((entry) => entry.id).sort()).toEqual([autoBackupId, "mine", "theirs"].sort());
  });
});

describe("BUG-213 the versions of files after a Restore", () => {
  const files = async () => Object.fromEntries((await prisma.note.findMany()).map(({ uid, version, updatedAt }) => [uid, { version, updatedAt }]));
  const save = (uid: string) => prisma.note.update({ where: { uid }, data: { version: { increment: 1 } } });

  it("are higher than any that a browser has seen, except for a file that is the same as before", async () => {
    await prisma.note.createMany({ data: ["same", "changed", "deleted"].map((uid) => ({ uid, title: uid, content: "Before", version: 5, userId: USER })) });
    const inBackup = await files();
    const file = await backUp("first");
    await save("changed");
    await save("changed");
    await prisma.note.create({ data: { uid: "new", title: "new", content: "After", version: 3, userId: USER } });
    await prisma.note.delete({ where: { uid: "deleted" } });
    const { autoBackupId } = await restoreLocalBackup(file, USER, undefined, "first");

    const restored = await files();
    expect(Object.keys(restored).sort()).toEqual(["changed", "deleted", "same"]);
    expect(restored.same).toEqual(inBackup.same);
    expect(restored.changed.version).toBeGreaterThan(7);
    expect(restored.deleted.version).toBeGreaterThan(1000);
    for (const uid of ["changed", "deleted"]) expect(restored[uid].updatedAt).toEqual(inBackup[uid].updatedAt);

    // Going back to the safety backup must not bring back a version that was seen after the first Restore.
    await save("changed");
    await restoreLocalBackup((await list()).find((entry) => entry.id === autoBackupId)!.filePath!, USER, undefined, autoBackupId);
    const back = await files();
    expect(back.changed.version).toBeGreaterThan(restored.changed.version! + 1);
    expect(back.new.version).toBeGreaterThan(1000);
    expect(back.same).toEqual(inBackup.same);
  });

  it("are raised in every kind of file, also in a large database", async () => {
    await addNotes(2100, "Before");
    for (const model of ["diagram", "drawing", "flowchart"] as const) {
      await (prisma[model] as any).create({ data: { uid: model, [model === "diagram" ? "name" : "title"]: model, version: 1, userId: USER } });
    }
    const file = await backUp("first");
    sql((db) => { for (const table of ["notes", "diagrams", "drawings", "flowcharts"]) db.exec(`UPDATE ${table} SET _version = 9`); });
    await restoreLocalBackup(file, USER, undefined, "first");
    for (const model of ["note", "diagram", "drawing", "flowchart"] as const) {
      expect(await (prisma[model] as any).count({ where: { version: { lte: 9 } } })).toBe(0);
    }
  });
});

describe("BUG-213 a backup of an older version", () => {
  it("can be used at once, with the tables and columns added since", async () => {
    const old = path.join(home, "old.db");
    sql((db) => {
      db.exec(schema);
      db.pragma("foreign_keys = OFF");
      db.exec("DROP TABLE notifications; DROP TABLE mcp_proposals; DROP TABLE ai_models; DROP TABLE ai_providers");
      db.exec("ALTER TABLE users DROP COLUMN login_locked_until; ALTER TABLE backups DROP COLUMN destinations; ALTER TABLE notes DROP COLUMN last_save");
      db.exec(`INSERT INTO users (id, email, password) VALUES ('${USER}', '${EMAIL}', 'x'); INSERT INTO notes (title, content, user_id) VALUES ('Old', 'Before', '${USER}')`);
    }, old);
    await performImportedSqliteRestore(readFileSync(old), USER, () => {});
    rmSync(old);

    expect(await prisma.user.findFirst({ where: { email: EMAIL } })).toMatchObject({ id: USER, loginLockedUntil: null });
    const note = await prisma.note.findFirstOrThrow({ where: { title: "Old" } });
    expect(note.uid).toBeTruthy();
    await prisma.note.update({ where: { id: note.id }, data: { lastSave: "1:s:1" } });
    expect(await prisma.notification.count()).toBe(0);
    expect(await prisma.mcpProposal.count()).toBe(0);
    expect(await prisma.aiProvider.count()).toBeGreaterThan(0);
    expect((await list()).map((entry) => entry.destinations)).toEqual(["local"]);
  }, 30_000);

  it("can have pages of another size", async () => {
    const other = path.join(home, "pages.db");
    sql((db) => {
      db.pragma("page_size = 1024");
      db.exec(schema);
      db.exec(`INSERT INTO users (id, email, password) VALUES ('${USER}', '${EMAIL}', 'x'); INSERT INTO notes (title, content) VALUES ('Old', 'Before')`);
    }, other);
    await performImportedSqliteRestore(readFileSync(other), USER, () => {});
    rmSync(other);
    expect(await count("Before")).toBe(1);
    expect(integrity()).toBe("ok");
  });
});

describe("BUG-213 a Restore that fails", () => {
  const damaged = (content: Buffer) => { const copy = Buffer.from(content); copy.fill(0x5a, 4096 * 3, 4096 * 9); return gzipSync(copy); };
  it.each([
    ["is cut short", (file: Buffer) => file.subarray(0, file.length - 40), /unexpected end of file/],
    ["has damaged pages", (file: Buffer) => damaged(gunzipSync(file)), /malformed|integrity check failed/],
    ["is no compressed file", () => "no database", /incorrect header check/],
    ["is empty", () => gzipSync(""), /Not an ERD Builder Pro database/],
    ["is no database", () => gzipSync("hello ".repeat(1000)), /not a database/],
  ])("changes nothing when the backup %s", async (_name, change, message) => {
    await addNotes(20, "Before");
    const file = await backUp("first");
    await addNotes(2, "After");
    writeFileSync(file, change(readFileSync(file)));
    const text = await failure(restoreLocalBackup(file, USER, undefined, "first"));
    expect(text).toMatch(message);
    expect(text).toMatch(/Your current data is preserved in pre-restore backup "PreRestore_/);
    expect([await count("Before"), await count("After")]).toEqual([20, 2]);
    expect((await list()).map((entry) => entry.status)).toEqual(["completed", "completed"]);
    expect(readdirSync(folder)).toHaveLength(2);
    expect(integrity()).toBe("ok");
  });
});
