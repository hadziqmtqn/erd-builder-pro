import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import path from "node:path";
import dotenv from "dotenv";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runWithTeamScope } from "../../lib/team-scope.js";

const fixture = vi.hoisted(() => ({ db: null as any }));
vi.mock("../../lib/prisma.js", () => ({ get prisma() { return fixture.db; } }));
vi.mock("../../lib/config.js", () => ({ isLocalPostgres: () => true, isDesktopMode: () => false, isSsoAuthMode: () => false }));

import { findByName, type SearchType } from "./find.js";

const enabled = process.env.TEAM_ACCESS_INTEGRATION === "1";
const schema = `test_search_${randomUUID().replaceAll("-", "")}`;
const [ann, ben, teamA, teamB] = Array.from({ length: 4 }, () => randomUUID());
let pool: pg.Pool;
let created = false;

const inTeam = (teamId: string, userId: string, query: string, type?: SearchType) =>
  runWithTeamScope({ mode: "team", teamId }, () => findByName(userId, query, type)) as ReturnType<typeof findByName>;
const personal = (userId: string, query: string, type?: SearchType) =>
  runWithTeamScope({ mode: "personal", teamId: null }, () => findByName(userId, query, type)) as ReturnType<typeof findByName>;
const names = async (found: ReturnType<typeof findByName>) => (await found).map(({ type, name }) => `${type}: ${name}`).sort();

/** Needs a disposable localhost PostgreSQL; run with TEAM_ACCESS_INTEGRATION=1. Set PRISMA_PG_LOCAL_CLIENT to use a client generated elsewhere. */
describe.skipIf(!enabled)("ERD-014.14 search with two users and two Teams in an isolated PostgreSQL schema", () => {
  beforeAll(async () => {
    dotenv.config({ quiet: true });
    const url = new URL(process.env.DATABASE_URL || "");
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname)) throw new Error("Search tests require a localhost disposable schema.");
    pool = new pg.Pool({ connectionString: url.toString(), max: 2 });
    await pool.query(`CREATE SCHEMA "${schema}"`);
    created = true;
    const sql = execFileSync(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.pg.prisma", "--script"], { encoding: "utf8", env: { ...process.env, DB_VARIANT: "pg" }, stdio: ["ignore", "pipe", "ignore"] });
    const connection = await pool.connect();
    try {
      await connection.query(`SET search_path TO "${schema}"`);
      await connection.query(sql.replaceAll('"public"', `"${schema}"`));
    } finally { connection.release(); }
    const require = createRequire(import.meta.url);
    const { PrismaClient } = require(process.env.PRISMA_PG_LOCAL_CLIENT || "@erdbpro/prisma-pg-local");
    const db = fixture.db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString(), max: 4 }, { schema }) });

    for (const [id, name] of [[ann, "ann"], [ben, "ben"]]) await db.user.create({ data: { id, email: `${name}@example.test`, name, password: "fixture-only" } });
    for (const [id, name] of [[teamA, "A"], [teamB, "B"]]) await db.team.create({ data: { id, name, status: "active" } });
    await db.teamMember.create({ data: { teamId: teamA, userId: ann, role: "staff", status: "active" } });
    await db.teamMember.create({ data: { teamId: teamB, userId: ben, role: "staff", status: "active" } });
    const project = (name: string, userId: string, teamId?: string, isDeleted = false) => db.project.create({ data: { name, userId, teamId, isDeleted } });
    const note = (title: string, userId: string, projectId: number | null, rest = {}) => db.note.create({ data: { uid: randomUUID(), title, userId, projectId, ...rest } });
    const shopA = await project("Order project A", ann, teamA);
    const shopB = await project("Order project B", ben, teamB);
    const own = await project("Order project of Ann", ann);
    const trashed = await project("Order project in the Trash", ann, teamA, true);
    await note("Order note A", ann, shopA.id);
    await note("Order note A in the Trash", ann, shopA.id, { isDeleted: true });
    await note("Order note in a deleted Project", ann, trashed.id);
    await note("Order note B", ben, shopB.id);
    await note("Order note of Ann", ann, own.id);
    await note("Order note without a Project", ann, null);
    await db.diagram.create({ data: { uid: randomUUID(), name: "Order ERD A", userId: ann, projectId: shopA.id } });
    await db.note.createMany({ data: Array.from({ length: 4000 }, (_, i) => ({ uid: randomUUID(), title: `Xenon ${i}`, userId: ann, projectId: own.id, updatedAt: new Date(Date.UTC(2020, 0, 1, 0, i)) })) });
  }, 60000);

  afterAll(async () => {
    if (created) await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
    await fixture.db?.$disconnect();
    await pool?.end();
  });

  it.each([["o"], ["order"], ["ORDER N"], [""]])("never gives a name of the other Team, of a Personal Workspace or of the Trash for \"%s\"", async query => {
    for (const [team, user, own] of [[teamA, ann, "A"], [teamB, ben, "B"]]) {
      for (const type of [undefined, "notes", "erd", "workspace"] as const) {
        for (const name of await names(inTeam(team, user, query, type))) expect(name).toMatch(new RegExp(` ${own}$`));
      }
    }
  });

  it("finds everything of the Team by its first letter", async () => {
    expect(await names(inTeam(teamA, ann, "o"))).toEqual(["erd: Order ERD A", "notes: Order note A", "workspace: Order project A"]);
    expect(await names(inTeam(teamB, ben, "o"))).toEqual(["notes: Order note B", "workspace: Order project B"]);
  });

  it("gives someone who is not in the Team nothing of it in their Personal Workspace", async () => {
    expect(await names(personal(ben, "order"))).toEqual([]);
    expect(await names(personal(ann, "order"))).toEqual(["notes: Order note of Ann", "notes: Order note without a Project", "workspace: Order project of Ann"]);
  });

  it("counts only the files outside the Trash", async () => {
    expect(await inTeam(teamA, ann, "order", "workspace")).toMatchObject([{ name: "Order project A", fileCount: 2 }]);
  });

  it("gives a few of thousands, the latest first, and takes little time for it", async () => {
    const start = performance.now();
    const found = await personal(ann, "x");
    const took = performance.now() - start;
    expect(found.map(({ name }) => name)).toEqual([3999, 3998, 3997, 3996, 3995, 3994].map(i => `Xenon ${i}`));
    expect(took).toBeLessThan(1000);
  });
});
