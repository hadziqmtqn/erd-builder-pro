import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import dotenv from "dotenv";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { runWithTeamScope } from "../../lib/team-scope.js";

const fixture = vi.hoisted(() => ({ db: null as any, lacks: "" }));
vi.mock("../../lib/prisma.js", () => ({ get prisma() { return fixture.db; } }));
vi.mock("../../lib/config.js", () => ({ isLocalPostgres: () => true, isDesktopMode: () => false, isDesktopInstall: () => false, isSsoAuthMode: () => false }));
vi.mock("../../lib/cloud-capability.js", () => ({ hasActiveCloudCapability: async (capability: string) => fixture.lacks !== "all" && capability !== fixture.lacks }));
vi.mock("../../lib/db-connectors/registry.js", () => ({ fetchSchema: vi.fn(), testConnection: vi.fn() }));

const enabled = process.env.TEAM_ACCESS_INTEGRATION === "1";
const schema = `test_pins_${randomUUID().replaceAll("-", "")}`;
const [ana, budi, teamA, teamB] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
let pool: pg.Pool;
let created = false;
let pins: typeof import("./service.js");
let counts: typeof import("../projects/file-page.js");

const inTeam = <T>(teamId: string, run: () => Promise<T>) => runWithTeamScope({ mode: "team", teamId }, run) as Promise<T>;
const inPersonal = <T>(run: () => Promise<T>) => runWithTeamScope({ mode: "personal", teamId: null }, run) as Promise<T>;
const titles = (list: { title: string }[]) => list.map(pin => pin.title);

/** Two users and two Teams. Needs a disposable localhost PostgreSQL; run with TEAM_ACCESS_INTEGRATION=1 (see projects/access.integration.test.ts). */
describe.skipIf(!enabled)("ERD-014.5 pins across workspaces in an isolated PostgreSQL schema", () => {
  beforeAll(async () => {
    dotenv.config({ quiet: true });
    const url = new URL(process.env.DATABASE_URL || "");
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname)) throw new Error("Pin tests require a localhost disposable schema.");
    pool = new pg.Pool({ connectionString: url.toString(), max: 2 });
    await pool.query(`CREATE SCHEMA "${schema}"`);
    created = true;
    const sql = execFileSync(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.pg.prisma", "--script"], { encoding: "utf8", env: { ...process.env, DB_VARIANT: "pg" }, stdio: ["ignore", "pipe", "ignore"] });
    const connection = await pool.connect();
    try {
      await connection.query(`SET search_path TO "${schema}"`);
      await connection.query(sql.replaceAll('"public"', `"${schema}"`));
      // The table as the migration makes it, twice, as on a database that db push already updated.
      await connection.query("DROP TABLE pinned_files");
      const migration = readFileSync(path.resolve("prisma/migrations-pg/20270102090000_add_pinned_files/migration.sql"), "utf8");
      await connection.query(migration);
      await connection.query(migration);
    } finally { connection.release(); }
    const { PrismaClient } = createRequire(import.meta.url)(process.env.PRISMA_PG_LOCAL_CLIENT || "@erdbpro/prisma-pg-local");
    fixture.db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString(), max: 4 }, { schema }) });
    [pins, counts] = await Promise.all([import("./service.js"), import("../projects/file-page.js")]);
  }, 30000);

  beforeEach(async () => {
    const db = fixture.db;
    fixture.lacks = "";
    for (const model of ["pinnedFile", "diagram", "note", "drawing", "flowchart", "project", "teamMember", "team", "user"]) await db[model].deleteMany();
    for (const [id, name] of [[ana, "ana"], [budi, "budi"]]) await db.user.create({ data: { id, name, email: `${name}@example.test`, password: "fixture-only" } });
    for (const [id, name] of [[teamA, "Team A"], [teamB, "Team B"]]) await db.team.create({ data: { id, name, status: "active" } });
    await db.teamMember.createMany({ data: [[teamA, ana], [teamA, budi], [teamB, ana]].map(([teamId, userId]) => ({ teamId, userId, role: "staff", status: "active" })) });
    await db.project.createMany({ data: [
      { id: 1, name: "Team A project", teamId: teamA, userId: budi }, { id: 2, name: "Team B project", teamId: teamB, userId: ana },
      { id: 3, name: "Ana's own", userId: ana }, { id: 4, name: "Budi's own", userId: budi },
    ] });
    await db.note.createMany({ data: [
      { uid: "a", title: "In Team A", projectId: 1, userId: budi }, { uid: "b", title: "In Team B", projectId: 2, userId: ana },
      { uid: "mine", title: "Ana's note", projectId: 3, userId: ana }, { uid: "his", title: "Budi's note", projectId: 4, userId: budi },
    ] });
    await db.diagram.create({ data: { uid: "erd-a", name: "Team A schema", projectId: 1, userId: ana } });
  });

  afterAll(async () => {
    if (created) await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
    await fixture.db?.$disconnect();
    await pool?.end();
  });

  it("shows each workspace only its own files, and a teammate nothing of it", async () => {
    await inTeam(teamA, () => pins.pinFile("notes", "a", ana));
    await inTeam(teamA, () => pins.pinFile("erd", "erd-a", ana));
    await inTeam(teamB, () => pins.pinFile("notes", "b", ana));
    await inPersonal(() => pins.pinFile("notes", "mine", ana));
    expect(titles(await inTeam(teamA, () => pins.listPins(ana)))).toEqual(["In Team A", "Team A schema"]);
    expect(titles(await inTeam(teamB, () => pins.listPins(ana)))).toEqual(["In Team B"]);
    expect(titles(await inPersonal(() => pins.listPins(ana)))).toEqual(["Ana's note"]);
    expect(await inTeam(teamA, () => pins.listPins(budi))).toEqual([]);
  });

  it("refuses a file of another workspace like a missing one", async () => {
    for (const [scope, uid, user] of [[teamA, "b", ana], [teamA, "his", ana], [teamA, "mine", ana], [teamB, "a", ana], [teamA, "missing", ana]] as const) {
      expect(await inTeam(scope, () => pins.pinFile("notes", uid, user))).toBeNull();
    }
    for (const uid of ["a", "his", "missing"]) expect(await inPersonal(() => pins.pinFile("notes", uid, ana))).toBeNull();
    expect(await fixture.db.pinnedFile.count()).toBe(0);
  });

  it("follows a file that moves to another Team", async () => {
    await inTeam(teamA, () => pins.pinFile("notes", "a", ana));
    await inTeam(teamA, () => pins.pinFile("notes", "a", budi));
    await fixture.db.note.update({ where: { uid: "a" }, data: { projectId: 2 } });
    expect(await inTeam(teamA, () => pins.listPins(budi))).toEqual([]);
    expect(await inTeam(teamA, () => pins.listPins(ana))).toEqual([]);
    expect(titles(await inTeam(teamB, () => pins.listPins(ana)))).toEqual(["In Team A"]);
  });

  it("leaves out a type that the Cloud plan lacks, and does not pin one", async () => {
    await inTeam(teamA, () => pins.pinFile("notes", "a", ana));
    await inTeam(teamA, () => pins.pinFile("erd", "erd-a", ana));
    fixture.lacks = "erd_builder";
    expect(titles(await inTeam(teamA, () => pins.listPins(ana)))).toEqual(["In Team A"]);
    expect(await inTeam(teamA, () => pins.pinFile("erd", "erd-a", budi))).toBeNull();
    expect(await inTeam(teamA, () => counts.countProjectFiles(ana))).toMatchObject({ 1: { files: 1 } });
    fixture.lacks = "all";
    expect(await inTeam(teamA, () => pins.listPins(ana))).toEqual([]);
    expect(await inTeam(teamA, () => counts.countProjectFiles(ana))).toEqual({});
  });

  it("lists and counts an ERD without a source, and not the hidden ERD of a database connection", async () => {
    await fixture.db.diagram.createMany({ data: [["old", null], ["live", "production_db"]].map(([uid, sourceType]) => ({ uid: String(uid), name: String(uid), projectId: 2, userId: ana, sourceType })) });
    const page = await inTeam(teamB, () => counts.listProjectFilePage(ana, { projectId: "2", type: "all", limit: 10, offset: 0, includeDbClient: false }));
    expect(page.data.map(row => row.uid).sort()).toEqual(["b", "old"]);
    expect(await inTeam(teamB, () => counts.countProjectFiles(ana))).toMatchObject({ 2: { files: page.total } });
  });

  it("counts the files of the active workspace only", async () => {
    const numbers = async (scope: <T>(run: () => Promise<T>) => Promise<T>) => Object.entries(await scope(() => counts.countProjectFiles(ana))).map(([id, { files }]) => `${id}: ${files}`);
    await fixture.db.note.create({ data: { uid: "loose", title: "Loose", userId: ana } });
    expect(await numbers(run => inTeam(teamA, run))).toEqual(["1: 2"]);
    expect(await numbers(run => inTeam(teamB, run))).toEqual(["2: 1"]);
    expect(await numbers(inPersonal)).toEqual(["3: 1", "null: 1"]);
  });

  it("pins a file once when two requests arrive together, and loses the pin with the file", async () => {
    await Promise.all([1, 2, 3, 4].map(() => inTeam(teamA, () => pins.pinFile("notes", "a", ana))));
    expect(await fixture.db.pinnedFile.count()).toBe(1);
    await fixture.db.note.delete({ where: { uid: "a" } });
    expect(await fixture.db.pinnedFile.count()).toBe(0);
  });

  it("sorts a Project page by the latest change in the database", async () => {
    await fixture.db.note.createMany({ data: [[5, "old"], [9, "new"]].map(([day, uid]) => ({ uid: String(uid), title: String(uid), projectId: 3, userId: ana, updatedAt: new Date(Date.UTC(2026, 11, Number(day))) })) });
    await fixture.db.note.update({ where: { uid: "mine" }, data: { updatedAt: null } });
    const page = (offset: number) => inPersonal(() => counts.listProjectFilePage(ana, { projectId: "3", type: "notes", limit: 2, offset, includeDbClient: false }));
    expect((await page(0)).data.map(row => row.uid)).toEqual(["new", "old"]);
    expect((await page(2)).data.map(row => row.uid)).toEqual(["mine"]);
  });
});
