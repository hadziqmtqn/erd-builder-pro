import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// BUG-212: backup and Restore of the app's own tables on a real server. The role of the app does not own the schema, as on
// most servers that somebody else runs, and its password has the characters that a shell changes.

const suite = process.env.DB_CLIENT_INTEGRATION === "1" ? describe : describe.skip;
const ADMIN = process.env.BACKUP_TEST_ADMIN_URL
  || `postgresql://erdbpro_test:erdbpro_test@127.0.0.1:${process.env.DB_CLIENT_PG_PORT || 55432}/postgres`;
const NAME = `erdbpro_restore_${process.pid}`;
const PASSWORD = `ra$HOME"si'a \`uji`;

suite("BUG-212 backup and Restore on PostgreSQL", () => {
  let home: string;
  let prisma: any;
  let backup: typeof import("./local-backup.js");

  const admin = async (sql: string, database?: string) => {
    const url = new URL(ADMIN);
    if (database) url.pathname = `/${database}`;
    const client = new pg.Client({ connectionString: url.toString() });
    await client.connect();
    try { return (await client.query({ text: sql, rowMode: "array" })).rows; } finally { await client.end(); }
  };
  const titles = async () => (await prisma.note.findMany({ orderBy: { title: "asc" } })).map((note: any) => `${note.title}: ${note.content}`);
  const addNote = (title: string) => prisma.note.create({ data: { title, content: "first", userId: "u1" } });
  const create = async (id: string) => {
    await prisma.backup.create({ data: { id, userId: "u1", name: id, status: "pending" } });
    const { filePath, fileSize } = await backup.createLocalBackup(id, "u1");
    await prisma.backup.update({ where: { id }, data: { filePath, fileSize, status: "completed" } });
    return filePath;
  };
  const failure = (file: string) => backup.restoreLocalBackup(file, "u1").then(() => { throw new Error("Restore reported success"); }, (error: Error) => error.message);

  beforeAll(async () => {
    home = mkdtempSync(path.join(os.tmpdir(), "erd-restore-test-"));
    const url = new URL(ADMIN);
    url.username = NAME;
    url.password = encodeURIComponent(PASSWORD);
    url.pathname = `/${NAME}`;
    vi.stubEnv("HOME", home);
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("ERD_INSTALL_MODE", "docker");
    vi.stubEnv("DATABASE_URL", `${url}?schema=public`);

    await admin(`CREATE ROLE ${NAME} LOGIN PASSWORD '${PASSWORD.replaceAll("'", "''")}'`);
    await admin(`CREATE DATABASE ${NAME}`);
    await admin(`GRANT ALL ON SCHEMA public TO ${NAME}`, NAME);
    const schema = execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.pg.prisma", "--script"],
      { env: { ...process.env, DB_VARIANT: "pg" }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    ({ prisma } = await import("./prisma.js"));
    backup = await import("./local-backup.js");
    for (const statement of schema.split(/;\n/)) if (statement.trim() && !statement.includes("CREATE SCHEMA")) await prisma.$executeRawUnsafe(statement);
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await admin(`DROP DATABASE IF EXISTS ${NAME}`);
    for (const role of [NAME, `${NAME}_reader`, `${NAME}_group`]) await admin(`DROP ROLE IF EXISTS ${role}`);
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await prisma.user.deleteMany();
    await prisma.note.deleteMany();
    await prisma.user.create({ data: { id: "u1", email: "admin@example.test", password: "x" } });
    await addNote("A");
    await addNote("B");
  });

  it("gives the files it changed a version that no browser has seen (BUG-213)", async () => {
    const versions = async () => Object.fromEntries((await prisma.note.findMany()).map((note: any) => [note.title, note]));
    for (const title of ["A", "B"]) await prisma.note.updateMany({ where: { title }, data: { uid: randomUUID() } });
    const inBackup = await versions();
    const file = await create("first");
    await prisma.note.updateMany({ where: { title: "A" }, data: { version: 7 } });
    await backup.restoreLocalBackup(file, "u1", undefined, "first");
    const restored = await versions();
    expect(restored.A.version).toBeGreaterThan(7);
    expect(restored.A.updatedAt).toEqual(inBackup.A.updatedAt);
    expect(restored.B).toEqual(inBackup.B);
  });

  it("brings everything back, and only that", async () => {
    const file = await create("first");
    await prisma.note.updateMany({ where: { title: "A" }, data: { content: "changed" } });
    await prisma.note.deleteMany({ where: { title: "B" } });
    await addNote("C");
    await prisma.$executeRawUnsafe("CREATE TYPE later_kind AS ENUM ('x')");
    await prisma.$executeRawUnsafe("CREATE TABLE later (id serial PRIMARY KEY, kind later_kind, note_id int REFERENCES notes(id))");
    await prisma.$executeRawUnsafe("CREATE VIEW later_view AS SELECT * FROM later");

    const { autoBackupId } = await backup.restoreLocalBackup(file, "u1", undefined, "first");
    expect(await titles()).toEqual(["A: first", "B: first"]);
    expect(await admin("SELECT to_regclass('public.later'), to_regclass('public.later_view'), to_regtype('public.later_kind')", NAME)).toEqual([[null, null, null]]);
    // The numbers go on after the ones in the backup, so the first new file is saved.
    await addNote("D");

    // Both backups are in the list with their files, so the Restore can be undone.
    const list = await prisma.backup.findMany({ where: { userId: "u1" } });
    expect(list.map((row: any) => [row.id, row.status, Boolean(row.filePath)]).sort()).toEqual([[autoBackupId, "completed", true], ["first", "completed", true]].sort());
    await backup.restoreLocalBackup(list.find((row: any) => row.id === autoBackupId).filePath, "u1", undefined, autoBackupId);
    expect(await titles()).toEqual(["A: changed", "C: first"]);
    expect(await admin("SELECT count(*)::int FROM public.later_view", NAME)).toEqual([[0]]);
    await prisma.$executeRawUnsafe("DROP TABLE later CASCADE");
    await prisma.$executeRawUnsafe("DROP TYPE later_kind");
  }, 60_000);

  it.each([
    ["ends in the middle of the rows", (sql: string) => sql.slice(0, sql.indexOf("\tfirst\t") + 3), /damaged or incomplete/],
    ["has a statement that the database refuses", (sql: string) => sql.replace("ALTER TABLE ONLY public.notes", "ALTER TABLE ONLY public.no_such_table"), /psql stopped with an error/],
  ])("changes nothing when the backup %s", async (_name, damage, message) => {
    const file = await create("first");
    const sql = gunzipSync(readFileSync(file)).toString();
    expect(damage(sql)).not.toBe(sql);
    writeFileSync(file, gzipSync(damage(sql)));
    await prisma.note.updateMany({ where: { title: "A" }, data: { content: "changed" } });
    await addNote("C");

    const text = await failure(file);
    expect(text).toMatch(/^Restore failed\. Nothing was changed\. /);
    expect(text).toMatch(message);
    for (const secret of [PASSWORD, "$HOME", "127.0.0.1", "postgresql://"]) expect(text).not.toContain(secret);
    expect(await titles()).toEqual(["A: changed", "B: first", "C: first"]);
    await addNote("D");
  }, 60_000);

  it("updates the tables of an older version, so files can be saved without a restart", async () => {
    await prisma.$executeRawUnsafe('ALTER TABLE "notes" DROP COLUMN "last_save"');
    const file = await create("first");
    await prisma.$executeRawUnsafe('ALTER TABLE "notes" ADD COLUMN "last_save" TEXT');
    await backup.restoreLocalBackup(file, "u1", undefined, "first");
    expect(await titles()).toEqual(["A: first", "B: first"]);
    await prisma.note.updateMany({ where: { title: "A" }, data: { lastSave: "s1" } });
    await addNote("C");
  }, 60_000);

  it("refuses a backup that also holds the schema of another program, and leaves both as they are", async () => {
    await admin(`CREATE SCHEMA other AUTHORIZATION ${NAME}; CREATE TABLE other.orders AS SELECT 1 AS id; ALTER TABLE other.orders OWNER TO ${NAME}`, NAME);
    const file = await create("first");
    await admin("INSERT INTO other.orders VALUES (2)", NAME);
    await addNote("C");
    expect(await failure(file)).toMatch(/^Restore failed\. Nothing was changed\. /);
    expect(await titles()).toEqual(["A: first", "B: first", "C: first"]);
    expect(await admin("SELECT count(*)::int FROM other.orders", NAME)).toEqual([[2]]);
    await admin("DROP SCHEMA other CASCADE", NAME);
  }, 60_000);

  it("keeps what an extension made and the rights of other roles on the schema", async () => {
    await admin(`CREATE EXTENSION IF NOT EXISTS citext SCHEMA public; GRANT USAGE ON SCHEMA public TO pg_monitor`, NAME);
    const file = await create("first");
    await backup.restoreLocalBackup(file, "u1", undefined, "first");
    expect(await admin("SELECT to_regtype('public.citext')::text, has_schema_privilege('pg_monitor', 'public', 'USAGE')", NAME)).toEqual([["citext", true]]);
    expect(await titles()).toEqual(["A: first", "B: first"]);
  }, 60_000);

  const owners = () => admin("SELECT DISTINCT tableowner::text FROM pg_tables WHERE schemaname = 'public'", NAME);

  it.each([["that is still there", "pg_monitor"], ["that is gone", "erdbpro_no_such_role"]])("restores a backup made with another role %s", async (_name, role) => {
    const file = await create("first");
    const sql = gunzipSync(readFileSync(file)).toString();
    const other = sql.replaceAll(` OWNER TO ${NAME};`, ` OWNER TO ${role};`);
    expect(other).not.toBe(sql);
    writeFileSync(file, gzipSync(other));
    await prisma.note.updateMany({ where: { title: "A" }, data: { content: "changed" } });
    await backup.restoreLocalBackup(file, "u1", undefined, "first");
    expect(await titles()).toEqual(["A: first", "B: first"]);
    expect(await owners()).toEqual([[NAME]]);
    await addNote("C");
  }, 60_000);

  it("gives the rights on tables back, except those of a role that is gone", async () => {
    await admin(`CREATE ROLE ${NAME}_reader; GRANT SELECT ON notes TO ${NAME}_reader, pg_monitor`, NAME);
    const file = await create("first");
    await admin(`DROP OWNED BY ${NAME}_reader; DROP ROLE ${NAME}_reader`, NAME);
    await prisma.note.deleteMany();
    await backup.restoreLocalBackup(file, "u1", undefined, "first");
    expect(await titles()).toEqual(["A: first", "B: first"]);
    expect(await admin("SELECT has_table_privilege('pg_monitor', 'notes', 'SELECT')", NAME)).toEqual([[true]]);
  }, 60_000);

  it("restores rights that another role gave", async () => {
    await admin(`CREATE ROLE ${NAME}_reader; GRANT SELECT ON notes TO ${NAME}_reader WITH GRANT OPTION; SET ROLE ${NAME}_reader; GRANT SELECT ON notes TO pg_monitor`, NAME);
    const file = await create("first");
    expect(gunzipSync(readFileSync(file)).toString()).toContain(`SET SESSION AUTHORIZATION ${NAME}_reader;`);
    await prisma.note.deleteMany();
    await backup.restoreLocalBackup(file, "u1", undefined, "first");
    expect(await titles()).toEqual(["A: first", "B: first"]);
    expect(await admin(`SELECT has_table_privilege('pg_monitor', 'notes', 'SELECT'), has_table_privilege('${NAME}_reader', 'notes', 'SELECT')`, NAME)).toEqual([[true, true]]);
    await admin(`DROP OWNED BY ${NAME}_reader CASCADE; DROP ROLE ${NAME}_reader`, NAME);
  }, 60_000);

  it("brings a function and a comment back as they were, whatever their lines look like", async () => {
    const body = `\nBEGIN\nGRANT SELECT ON notes TO pg_monitor;\nALTER TABLE notes OWNER TO pg_monitor;\nSET statement_timeout = 0;\nEND`;
    const comment = `It's a note\nGRANT SELECT ON notes TO pg_monitor;\nCOMMENT ON EXTENSION citext IS 'x';\nCOPY public.notes (id) FROM stdin;`;
    await prisma.$executeRawUnsafe(`CREATE FUNCTION later_rights() RETURNS void LANGUAGE plpgsql AS $x$${body}$x$`);
    await prisma.$executeRawUnsafe(`COMMENT ON TABLE notes IS '${comment.replaceAll("'", "''")}'`);
    const file = await create("first");
    await backup.restoreLocalBackup(file, "u1", undefined, "first");
    expect(await admin("SELECT prosrc, obj_description('notes'::regclass) FROM pg_proc WHERE proname = 'later_rights'", NAME)).toEqual([[body, comment]]);
    expect(await titles()).toEqual(["A: first", "B: first"]);
    await prisma.$executeRawUnsafe("DROP FUNCTION later_rights()");
    await prisma.$executeRawUnsafe("COMMENT ON TABLE notes IS NULL");
  }, 60_000);

  it("keeps an owner that the role of the app may set", async () => {
    await admin(`CREATE ROLE ${NAME}_group; GRANT ${NAME}_group TO ${NAME}; GRANT ALL ON SCHEMA public TO ${NAME}_group; ALTER TABLE notes OWNER TO ${NAME}_group`, NAME);
    const file = await create("first");
    await prisma.note.deleteMany();
    await backup.restoreLocalBackup(file, "u1", undefined, "first");
    expect(await titles()).toEqual(["A: first", "B: first"]);
    expect(await admin("SELECT tableowner::text FROM pg_tables WHERE tablename = 'notes'", NAME)).toEqual([[`${NAME}_group`]]);
    await admin(`ALTER TABLE notes OWNER TO ${NAME}; DROP OWNED BY ${NAME}_group`, NAME);
  }, 60_000);
});
