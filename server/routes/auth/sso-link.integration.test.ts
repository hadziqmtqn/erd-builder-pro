import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import path from "node:path";
import dotenv from "dotenv";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { runWithTeamScope } from "../../lib/team-scope.js";

const fixture = vi.hoisted(() => ({ db: null as any }));
vi.mock("../../lib/prisma.js", () => ({ get prisma() { return fixture.db; } }));
vi.mock("../../lib/config.js", () => ({
  isLocalPostgres: () => true, isDesktopMode: () => false, isSsoAuthMode: () => true, useLocalAuth: () => true,
  getSsoConfig: () => ({ configured: true, issuerUrl: "https://account.example.test", appUrl: "https://cloud.example.test" }),
}));

const enabled = process.env.STORAGE_USAGE_INTEGRATION === "1";
const schema = `test_sso_link_${randomUUID().replaceAll("-", "")}`;
const PASSWORD = "fixture-only";
type Person = { id: string; email: string; subject: string; temporaryId: string };
let pool: pg.Pool;
let created = false;
let sso: typeof import("./sso.js");
let quota: typeof import("../../lib/personal-file-quota.js");
let storedPassword = "";

/** A Cloud account from before SSO, and the temporary account that an earlier SSO sign-in made for the same person. */
async function newPerson(): Promise<Person> {
  const person = { id: randomUUID(), email: `${randomUUID()}@example.test`, subject: randomUUID(), temporaryId: randomUUID() };
  await fixture.db.user.create({ data: { id: person.id, email: person.email, name: "Person", password: storedPassword } });
  await fixture.db.user.create({ data: { id: person.temporaryId, email: sso.ssoStorageEmail(person.subject), ssoSubject: person.subject, ssoEmail: person.email, name: "Person", password: storedPassword } });
  return person;
}

/** Sends the password form of the linking page; the access token carries the identity that the account site answers. */
async function link(person: Person): Promise<{ status: number; body: any }> {
  const answer = { status: 200, body: null as any };
  const req = { cookies: { erdbpro_sso_link_token: Buffer.from(JSON.stringify({ id: person.subject, email: person.email })).toString("base64url") }, body: { password: PASSWORD }, header: () => undefined };
  const res: any = { status: (status: number) => { answer.status = status; return res; }, json: (body: any) => { answer.body = body; return res; }, cookie: () => res, clearCookie: () => res };
  await sso.linkSsoAccount(req as any, res);
  return answer;
}

const createNote = (userId: string, afterInsert: () => Promise<void> = async () => undefined) =>
  runWithTeamScope({ mode: "personal", teamId: null }, () => quota.createPersonalFile("notes", userId, async (db) => {
    const note = await db.note.create({ data: { uid: randomUUID(), title: "File", userId } });
    await afterInsert();
    return note;
  }));

/** Needs a disposable localhost PostgreSQL schema; run with STORAGE_USAGE_INTEGRATION=1 and PRISMA_PG_LOCAL_CLIENT. */
describe.skipIf(!enabled)("Cloud accounts linked at the same moment", () => {
  beforeAll(async () => {
    dotenv.config({ quiet: true });
    const url = new URL(process.env.DATABASE_URL || "");
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname)) throw new Error("SSO linking tests require a localhost disposable schema.");
    pool = new pg.Pool({ connectionString: url.toString(), max: 2 });
    await pool.query(`CREATE SCHEMA "${schema}"`);
    created = true;
    const sql = execFileSync(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.pg.prisma", "--script"], { encoding: "utf8", env: { ...process.env, DB_VARIANT: "pg" }, stdio: ["ignore", "pipe", "ignore"] });
    const connection = await pool.connect();
    try {
      await connection.query(`SET search_path TO "${schema}"`);
      await connection.query(sql.replaceAll('"public"', `"${schema}"`));
    } finally { connection.release(); }
    const { PrismaClient } = createRequire(import.meta.url)(process.env.PRISMA_PG_LOCAL_CLIENT || "@erdbpro/prisma-pg-local");
    fixture.db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString(), max: 10 }, { schema }) });
    sso = await import("./sso.js");
    quota = await import("../../lib/personal-file-quota.js");
    storedPassword = (await import("../../lib/desktop-auth.js")).hashPassword(PASSWORD);
    vi.stubGlobal("fetch", async (_url: string, init: any) => {
      const user = JSON.parse(Buffer.from(String(init.headers.Authorization).slice("Bearer ".length), "base64url").toString());
      return new Response(JSON.stringify({ user, workspaces: [] }), { status: 200 });
    });
  }, 60000);

  beforeEach(async () => {
    for (const model of ["note", "session", "user"]) await fixture.db[model].deleteMany();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (created) await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
    await fixture.db?.$disconnect();
    await pool?.end();
  });

  it("links three people who send their password at the same moment", async () => {
    const answers: unknown[] = [];
    for (let round = 0; round < 5; round++) {
      const people = [await newPerson(), await newPerson(), await newPerson()];
      answers.push(...(await Promise.all(people.map(link))).filter((answer) => answer.status !== 200));
    }
    expect(answers).toEqual([]);
    expect(await fixture.db.user.count({ where: { email: { endsWith: "@sso.erdbpro.invalid" } } })).toBe(0);
  }, 60000);

  it("links a person while other people create files", async () => {
    const writer = randomUUID();
    await fixture.db.user.create({ data: { id: writer, email: `${writer}@example.test`, password: storedPassword, cloudPersonalEntitlement: JSON.stringify({ product_type: "cloud", revision: "a".repeat(64), capabilities: {}, limits: { max_members: null, ai_credits: 0, max_personal_files_per_feature: null }, period_start: null, period_end: null }) } });
    const failures: unknown[] = [];
    for (let round = 0; round < 5; round++) {
      const person = await newPerson();
      const [answer, file] = await Promise.allSettled([link(person), createNote(writer)]);
      if (answer.status === "rejected" || answer.value.status !== 200) failures.push(answer);
      if (file.status === "rejected") failures.push(file.reason);
    }
    expect(failures).toEqual([]);
  }, 60000);

  it("keeps the temporary account when it gets its first file while the link is checked", async () => {
    const person = await newPerson();
    let commit = () => {};
    let inserted = () => {};
    const fileIsInserted = new Promise<void>((resolve) => { inserted = resolve; });
    const mayCommit = new Promise<void>((resolve) => { commit = resolve; });
    const file = createNote(person.temporaryId, async () => { inserted(); await mayCommit; });
    await fileIsInserted;

    // The link does not see the file yet, and its delete of the temporary account waits for the file's transaction.
    const answer = link(person);
    await vi.waitFor(async () => {
      const waiting = await pool.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE $1 AND pid <> pg_backend_pid()", [`%DELETE FROM "${schema}"."users"%`]);
      expect(waiting.rowCount).toBe(1);
    }, { timeout: 4000, interval: 20 });
    commit();

    const note: any = await file;
    expect(await answer).toMatchObject({ status: 409, body: { error: expect.stringContaining("already owns another Cloud account or data") } });
    expect(await fixture.db.note.findUnique({ where: { id: note.id } })).toMatchObject({ userId: person.temporaryId });
    expect(await fixture.db.user.count({ where: { id: { in: [person.id, person.temporaryId] } } })).toBe(2);
  }, 60000);
});
