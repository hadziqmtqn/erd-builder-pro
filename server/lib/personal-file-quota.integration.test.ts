import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import path from "node:path";
import dotenv from "dotenv";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { runWithTeamScope } from "./team-scope.js";

const CEILING = 60;
const fixture = vi.hoisted(() => {
  process.env.CLOUD_TEAM_FILE_CEILING = "60";
  return { db: null as any };
});
vi.mock("./prisma.js", () => ({ get prisma() { return fixture.db; } }));
vi.mock("./config.js", () => ({ isLocalPostgres: () => true, isDesktopMode: () => false, isSsoAuthMode: () => true, useLocalAuth: () => true }));

const enabled = process.env.STORAGE_USAGE_INTEGRATION === "1";
const schema = `test_file_quota_${randomUUID().replaceAll("-", "")}`;
const ROUNDS = 50;
type Feature = "diagrams" | "notes" | "drawings" | "flowcharts";
type Place = { userId: string; teamId: string | null; projectId: number | null };
let pool: pg.Pool;
let created = false;
let quota: typeof import("./personal-file-quota.js");

const entitlement = (limits: Record<string, unknown>) => JSON.stringify({
  product_type: "cloud",
  revision: "a".repeat(64),
  capabilities: {},
  limits: { max_members: 5, ai_credits: 0, ...limits },
  period_start: null,
  period_end: null,
});

async function newTeam(limits: Record<string, unknown> = {}): Promise<Place> {
  const db = fixture.db;
  const userId = randomUUID();
  const teamId = randomUUID();
  await db.user.create({ data: { id: userId, email: `${userId}@example.test`, name: "Owner", password: "fixture-only" } });
  await db.team.create({ data: { id: teamId, name: "Team", status: "active", cloudEntitlement: entitlement(limits) } });
  const project = await db.project.create({ data: { name: "Project", teamId, userId } });
  return { userId, teamId, projectId: project.id };
}

async function newPerson(limits: Record<string, unknown> | null = null): Promise<Place> {
  const userId = randomUUID();
  await fixture.db.user.create({ data: { id: userId, email: `${userId}@example.test`, name: "Person", password: "fixture-only", cloudPersonalEntitlement: limits && entitlement(limits) } });
  return { userId, teamId: null, projectId: null };
}

function createFile(place: Place, feature: Feature = "notes"): Promise<unknown> {
  const name = feature === "diagrams" ? { name: "File" } : { title: "File" };
  return runWithTeamScope({ mode: place.teamId ? "team" : "personal", teamId: place.teamId }, () =>
    quota.createPersonalFile(feature, place.userId, (db) => db[feature.slice(0, -1)].create({ data: { uid: randomUUID(), ...name, projectId: place.projectId, userId: place.userId } })));
}

/** Everybody creates a file at the same moment, again and again; the answer lists what went wrong. */
async function failuresOf(places: Place[], rounds = ROUNDS): Promise<string[]> {
  const failures: string[] = [];
  for (let round = 0; round < rounds; round++) {
    for (const outcome of await Promise.allSettled(places.map((place) => createFile(place)))) {
      if (outcome.status === "rejected") failures.push(outcome.reason?.code ?? outcome.reason?.message);
    }
  }
  return failures;
}

/** Twenty requests at the same moment: how many got a file, and the codes of the refusals. */
async function rush(create: (request: number) => Promise<unknown>) {
  const outcomes = await Promise.allSettled(Array.from({ length: 20 }, (_, request) => create(request)));
  const refused = outcomes.flatMap((outcome) => outcome.status === "rejected" ? [outcome.reason?.code ?? outcome.reason?.message] : []);
  return { created: outcomes.length - refused.length, refusals: [...new Set(refused)] };
}

/** Needs a disposable localhost PostgreSQL schema; run with STORAGE_USAGE_INTEGRATION=1 and PRISMA_PG_LOCAL_CLIENT. */
describe.skipIf(!enabled)("Cloud files created at the same moment", () => {
  beforeAll(async () => {
    dotenv.config({ quiet: true });
    const url = new URL(process.env.DATABASE_URL || "");
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname)) throw new Error("File quota tests require a localhost disposable schema.");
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
    // The same pool size as the server.
    fixture.db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString(), max: 10 }, { schema }) });
    quota = await import("./personal-file-quota.js");
  }, 60000);

  beforeEach(async () => {
    for (const model of ["diagram", "note", "drawing", "flowchart", "project", "team", "user"]) await fixture.db[model].deleteMany();
  });

  afterAll(async () => {
    if (created) await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
    await fixture.db?.$disconnect();
    await pool?.end();
  });

  it("creates every file of two Teams", async () => {
    const teams = [await newTeam(), await newTeam()];
    expect(await failuresOf(teams)).toEqual([]);
    expect(await fixture.db.note.count()).toBe(ROUNDS * 2);
  }, 60000);

  it("creates every file of five Teams", async () => {
    const teams = await Promise.all(Array.from({ length: 5 }, () => newTeam()));
    expect(await failuresOf(teams)).toEqual([]);
    expect(await fixture.db.note.count()).toBe(ROUNDS * 5);
  }, 60000);

  it("creates every file of two Personal Workspaces, two members of one Team and another Team", async () => {
    const unlimited = { max_personal_files_per_feature: null };
    const team = await newTeam();
    const places = [await newPerson(unlimited), await newPerson(unlimited), team, team, await newTeam()];
    expect(await failuresOf(places, 25)).toEqual([]);
    expect(await fixture.db.note.count()).toBe(25 * 5);
  }, 60000);

  it("gives the last free place of a Trial Team to one of twenty requests", async () => {
    const team = await newTeam({ max_team_files_per_feature: 3 });
    for (let file = 0; file < 2; file++) await createFile(team);
    expect(await rush(() => createFile(team))).toEqual({ created: 1, refusals: ["TEAM_FILE_QUOTA_EXCEEDED"] });
    expect(await fixture.db.note.count()).toBe(3);
  }, 60000);

  it("gives the last free place of a Personal Workspace to one of twenty requests", async () => {
    const person = await newPerson();
    for (let file = 0; file < 2; file++) await createFile(person);
    expect(await rush(() => createFile(person))).toEqual({ created: 1, refusals: ["PERSONAL_FILE_QUOTA_EXCEEDED"] });
    expect(await fixture.db.note.count()).toBe(3);
  }, 60000);

  it("gives the last free place under the Team ceiling to one of twenty requests for any feature", async () => {
    const team = await newTeam();
    await fixture.db.note.createMany({ data: Array.from({ length: CEILING - 1 }, () => ({ uid: randomUUID(), title: "File", projectId: team.projectId, userId: team.userId })) });
    const features: Feature[] = ["diagrams", "notes", "drawings", "flowcharts"];
    expect(await rush((request) => createFile(team, features[request % 4]))).toEqual({ created: 1, refusals: ["TEAM_FILE_QUOTA_EXCEEDED"] });
    const counts = await Promise.all(features.map((feature) => fixture.db[feature.slice(0, -1)].count()));
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(CEILING);
  }, 60000);
});
