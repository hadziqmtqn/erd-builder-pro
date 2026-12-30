import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// BUG-212: Restore on PostgreSQL. pg_dump and psql are small scripts here that write down how they were called; the same
// steps with a real server are in local-backup.integration.test.ts.

const db = vi.hoisted(() => ({
  records: new Map<string, any>(),
  users: [{ id: "u1" }],
  logged: [] as string[],
}));
vi.mock("./logger.js", () => {
  const log = (fields: any, message?: string) => {
    const text = JSON.stringify(fields, (_key, value) => value instanceof Error ? { ...value, message: value.message, stack: value.stack } : value);
    db.logged.push(`${message} ${text}`);
  };
  return { logger: { info: log, warn: log, error: log } };
});
vi.mock("./startup-migration.js", () => ({ applySchemaMigrations: vi.fn(), backfillUids: vi.fn() }));
vi.mock("./prisma.js", () => ({
  prisma: {
    $connect: async () => {}, $disconnect: async () => {},
    $transaction: (steps: Promise<unknown>[]) => Promise.all(steps),
    userPreference: { findUnique: async () => null },
    user: { findMany: async () => db.users },
    backup: {
      create: async ({ data }: any) => { db.records.set(data.id, data); return data; },
      update: async ({ where, data }: any) => { const row = { ...db.records.get(where.id), ...data }; db.records.set(where.id, row); return row; },
      findMany: async () => [...db.records.values()],
      deleteMany: async () => db.records.clear(),
      createMany: async ({ data }: any) => { for (const row of data) db.records.set(row.id, row); },
    },
  },
}));

import { createLocalBackup, restoreLocalBackup } from "./local-backup.js";
import { dumpPostgres } from "./postgres-backup.js";

const PASSWORD = `ra$HOME"si'a uji`;
const ADDRESS = "db.office.internal";
const URL_WITH_PASSWORD = `postgresql://erd:${encodeURIComponent(PASSWORD)}@${ADDRESS}:5432/erd?schema=public&sslmode=disable`;
const DUMP = `--
-- PostgreSQL database dump
--

SET transaction_timeout = 0;
ALTER SCHEMA public OWNER TO postgres;
CREATE TABLE public.notes (
    id integer NOT NULL,
    title text
);
COPY public.notes (id, title) FROM stdin;
1	é first
2	ALTER SCHEMA public OWNER TO postgres;
3	GRANT SELECT ON TABLE public.notes TO reader;
\\.
ALTER TABLE public.notes OWNER TO erd_old;
GRANT SELECT ON TABLE public.notes TO reader;
--
-- PostgreSQL database dump complete
--

`;

let home: string;
const backups = () => path.join(home, "ERD Builder Pro");
const called = (tool: string, what: string) => existsSync(path.join(home, `${tool}.${what}`)) ? readFileSync(path.join(home, `${tool}.${what}`), "utf8") : null;

/** Puts a tool in PATH that notes its arguments, its password and the file it gets, then does what the test asks. */
function fakeTool(tool: "pg_dump" | "psql", behaviour: string) {
  writeFileSync(path.join(home, "bin", tool), `#!/bin/sh
printf '%s\\n' "$@" > '${home}/${tool}.args'
printf '%s' "$PGPASSWORD" > '${home}/${tool}.password'
for a in "$@"; do case "$a" in --file=*) cat "\${a#--file=}" > '${home}/${tool}.file';; esac; done
${behaviour}
`, { mode: 0o755 });
}

beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), "erd-backup-test-"));
  for (const dir of ["bin", "ERD Builder Pro"]) mkdirSync(path.join(home, dir));
  writeFileSync(path.join(home, "dump.sql"), DUMP);
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.stubEnv("PATH", `${path.join(home, "bin")}:${process.env.PATH}`);
  vi.stubEnv("PGPASSWORD", undefined);
  vi.stubEnv("DATABASE_URL", URL_WITH_PASSWORD);
  db.records.clear();
  db.logged.length = 0;
  fakeTool("pg_dump", `cat '${home}/dump.sql'`);
  fakeTool("psql", "exit 0");
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

/** Neither the password, in any spelling, nor the address may be in a text. */
function expectNoSecret(text: string) {
  for (const secret of [PASSWORD, encodeURIComponent(PASSWORD), "$HOME", "uji", ADDRESS, "postgresql://"]) expect(text).not.toContain(secret);
}

function backupFile(content: Buffer | string = gzipSync(DUMP)) {
  const file = path.join(backups(), "old.sql.gz");
  writeFileSync(file, content);
  db.records.set("old", { id: "old", userId: "u1", name: "Old", status: "completed", filePath: file });
  return file;
}
const restore = (content?: Buffer | string) => restoreLocalBackup(backupFile(content), "u1", undefined, "old");
const failure = (content?: Buffer | string) => restore(content).then(() => { throw new Error("Restore reported success"); }, (error: Error) => error);

describe.skipIf(process.platform === "win32")("BUG-212 PostgreSQL backup", () => {
  it("gives pg_dump a password with $, quotes and spaces unchanged, and not as an argument", async () => {
    const { filePath, fileSize } = await createLocalBackup("b1", "u1");
    expect(gunzipSync(readFileSync(filePath)).toString()).toBe(DUMP);
    expect(fileSize).toBe(readFileSync(filePath).length);
    expect(called("pg_dump", "password")).toBe(PASSWORD);
    expect(called("pg_dump", "args")).toContain(`postgresql://erd@${ADDRESS}:5432/erd?sslmode=disable`);
    expect(called("pg_dump", "args")).not.toContain("uji");
  });

  it.each([
    ["written as it is", `postgresql://erd:${PASSWORD}@${ADDRESS}/erd`, PASSWORD],
    ["with a percent sign that is no escape", `postgresql://erd:50%off@${ADDRESS}/erd`, "50%off"],
    ["as a parameter, for a socket", `postgresql://erd@/erd?host=/run/pg&password=ra%24x`, "ra$x"],
  ])("reads a password %s", async (_name, url, password) => {
    vi.stubEnv("DATABASE_URL", url);
    await createLocalBackup("b1", "u1");
    expect(called("pg_dump", "password")).toBe(password);
    expect(called("pg_dump", "args")).not.toContain("ra$");
  });

  it("leaves no file and no secret behind when pg_dump fails", async () => {
    fakeTool("pg_dump", `echo 'pg_dump: error: connection to server at "${ADDRESS}" (10.1.2.3), port 5432 failed: FATAL:  password authentication failed for user "erd"' >&2; exit 1`);
    const error = await createLocalBackup("b1", "u1").catch((e: Error) => e) as Error;
    expect(error.message).toMatch(/backup failed/i);
    expectNoSecret(error.message);
    expectNoSecret(db.logged.join("\n"));
    expect(db.logged.join("\n")).toContain("password authentication failed");
    expect(db.logged.join("\n")).not.toContain("10.1.2.3");
    expect(readdirSync(backups())).toEqual([]);
  });

  it("says so when the file cannot be written", async () => {
    await expect(dumpPostgres(path.join(home, "missing", "b.sql.gz"))).rejects.toThrow("The backup file could not be written.");
  });

  it("says so when pg_dump is not installed", async () => {
    rmSync(path.join(home, "bin", "pg_dump"));
    vi.stubEnv("PATH", path.join(home, "bin"));
    const error = await createLocalBackup("b1", "u1").catch((e: Error) => e) as Error;
    expect(error.message).toContain("pg_dump is not installed");
    expectNoSecret(error.message);
    expect(readdirSync(backups())).toEqual([]);
  });
});

describe.skipIf(process.platform === "win32")("BUG-212 PostgreSQL Restore", () => {
  it("runs the whole backup in one transaction that empties the schema first and stops at the first error", async () => {
    const result = await restore();
    const args = called("psql", "args")!;
    expect(args).toContain("--single-transaction");
    expect(args).toContain("ON_ERROR_STOP=1");
    expect(args).toContain("DROP %s IF EXISTS public.");
    expect(args).toContain("--no-psqlrc");
    expect(args.indexOf("DROP %s")).toBeLessThan(args.indexOf("--file="));
    expect(called("psql", "password")).toBe(PASSWORD);
    expect(args).not.toContain("uji");
    expectNoSecret(db.logged.join("\n"));
    // Both the backup and the safety backup stay in the list, with their files.
    expect(db.records.get("old")).toMatchObject({ status: "completed", filePath: path.join(backups(), "old.sql.gz") });
    expect(db.records.get(result.autoBackupId)).toMatchObject({ status: "completed", filePath: expect.stringContaining(backups()) });
    expect(readdirSync(backups())).toHaveLength(2);
  });

  it("leaves out only the lines about the schema itself, and no text of a row", async () => {
    await restore();
    const sql = called("psql", "file")!;
    expect(sql).toContain("1\té first\n2\tALTER SCHEMA public OWNER TO postgres;\n3\tGRANT SELECT ON TABLE public.notes TO reader;\n\\.\n");
    expect(sql.match(/ALTER SCHEMA/g)).toHaveLength(1);
    // PostgreSQL 16 and older do not know this setting and would refuse the whole file.
    expect(sql).not.toMatch(/^SET transaction_timeout/m);
    expect(sql).toContain("CREATE TABLE public.notes (\n    id integer NOT NULL,\n    title text\n);\n");
  });

  it("lets an owner or a right fail without the rest", async () => {
    await restore();
    for (const statement of ["ALTER TABLE public.notes OWNER TO erd_old;", "GRANT SELECT ON TABLE public.notes TO reader;"]) {
      expect(called("psql", "file")).toMatch(new RegExp(`^DO .* BEGIN ${statement} EXCEPTION WHEN .*;$`, "m"));
    }
  });

  it.each([
    ["a function", "CREATE FUNCTION public.f() RETURNS void\n    LANGUAGE plpgsql\n    AS $_$\nBEGIN\n-- it's\nGRANT SELECT ON TABLE public.notes TO reader;\nEND $_$;"],
    ["a text", "COMMENT ON TABLE public.notes IS 'It''s -- $$\nALTER TABLE public.notes OWNER TO erd_old;\n-- PostgreSQL database dump complete\n';"],
    ["a name", 'COMMENT ON COLUMN public.notes."a\'b\nGRANT x TO y;\n" IS \'x\';'],
  ])("changes no line inside %s", async (_name, statement) => {
    await restore(gzipSync(DUMP.replace("COPY public.notes", () => `${statement}\nCOPY public.notes`)));
    const sql = called("psql", "file")!;
    expect(sql).toContain(`${statement}\nCOPY public.notes`);
    expect(sql).toMatch(/^DO .* BEGIN GRANT SELECT ON TABLE public\.notes TO reader; /m);
  });

  it.each([
    ["ends inside a text", () => gzipSync("COMMENT ON TABLE public.notes IS '\n-- PostgreSQL database dump complete\n")],
    ["ends in the middle of the rows", () => gzipSync(DUMP.slice(0, DUMP.indexOf("first") + 5))],
    ["ends between two statements", () => gzipSync(DUMP.slice(0, DUMP.indexOf("COPY")))],
    ["has a damaged compressed part", () => { const file = gzipSync(DUMP); return file.subarray(0, file.length - 40); }],
    ["is no compressed file", () => DUMP],
    ["is an SQLite database", () => gzipSync("SQLite format 3\0")],
  ])("changes nothing and says that Restore failed when the file %s", async (_name, content) => {
    const error = await failure(content());
    expect(called("psql", "args")).toBeNull();
    expect(error.message).toMatch(/^Restore failed\. Nothing was changed\. .*damaged or incomplete/);
    expect(error.message).toMatch(/pre-restore backup "PreRestore_/);
    expect(db.records.get("old").status).toBe("completed");
    expect(readdirSync(backups())).toHaveLength(2);
  });

  it("keeps the address, the password and the rows out of the message and the log when psql fails", async () => {
    fakeTool("psql", `echo 'psql:/x/old.sql:9: ERROR:  invalid input for "${ADDRESS}" and ${PASSWORD.replace("'", "'\\''")}' >&2; echo 'CONTEXT:  COPY notes, line 2: "secret row"' >&2; exit 3`);
    const error = await failure();
    expect(error.message).toMatch(/^Restore failed\. Nothing was changed\./);
    expectNoSecret(error.message);
    expectNoSecret(db.logged.join("\n"));
    expect(db.logged.join("\n")).toContain("invalid input for");
    expect(db.logged.join("\n")).not.toContain("secret row");
  });

  it.each([
    [`invalid input syntax for type integer: "secret "row""`, "invalid input syntax for type integer: [REDACTED]"],
    [`value "secret row" is out of range for type integer`, "value [REDACTED]"],
    [`invalid input syntax for type integer: "secret`, "invalid input syntax for type integer: [REDACTED]"],
  ])("logs which row was refused, but not its text: %s", async (reason, logged) => {
    fakeTool("psql", `echo 'psql:/x/old.sql:9: ERROR:  ${reason}' >&2; echo 'CONTEXT:  COPY notes, line 2, column id: "secret row"' >&2; exit 3`);
    await failure();
    const log = db.logged.join("\n");
    expect(log).toContain(`${logged} (COPY notes, line 2, column id)`);
    expect(log).not.toContain("secret");
  });

  it("logs the name of what the database refused outside the rows", async () => {
    fakeTool("psql", `echo 'psql:/x/old.sql:9: ERROR:  relation "public.orders" already exists' >&2; exit 3`);
    await failure();
    expect(db.logged.join("\n")).toContain('relation \\"public.orders\\" already exists');
  });

  it("does not start when the safety backup fails, and keeps the secrets out of that message too", async () => {
    fakeTool("pg_dump", "exit 1");
    const error = await failure();
    expect(error.message).toMatch(/^Restore failed\. Nothing was changed\. .*safety backup/);
    expectNoSecret(error.message);
    expectNoSecret(db.logged.join("\n"));
    expect(called("psql", "args")).toBeNull();
  });
});

describe("SQLite backup and Restore stay as they were", () => {
  it("brings the rows back, and names the safety backup when the file is damaged", async () => {
    const file = path.join(home, "data.db");
    vi.stubEnv("DATABASE_URL", `file:${file}`);
    const run = (sql: string) => { const sqlite = new Database(file); try { return sqlite.exec(sql).prepare("SELECT t FROM notes ORDER BY t").pluck().all(); } finally { sqlite.close(); } };
    run("CREATE TABLE notes (t TEXT); INSERT INTO notes VALUES ('one')");
    const { filePath } = await createLocalBackup("b1", "u1");
    run("UPDATE notes SET t = 'two'; INSERT INTO notes VALUES ('three')");
    await restoreLocalBackup(filePath, "u1", undefined, "b1");
    expect(run("")).toEqual(["one"]);

    writeFileSync(filePath, "no database");
    await expect(restoreLocalBackup(filePath, "u1")).rejects.toThrow(/incorrect header check\. Your current data is preserved in pre-restore backup "PreRestore_/);
    expect(run("")).toEqual(["one"]);
  });
});
