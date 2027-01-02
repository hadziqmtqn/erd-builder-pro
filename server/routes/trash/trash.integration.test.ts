import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import path from "node:path";
import dotenv from "dotenv";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { runWithTeamScope } from "../../lib/team-scope.js";

const fixture = vi.hoisted(() => ({ db: null as any, sent: [] as string[], withFlowcharts: true }));
vi.mock("../../lib/prisma.js", () => ({ get prisma() { return fixture.db; } }));
vi.mock("../../lib/config.js", () => ({ isLocalPostgres: () => true, isDesktopMode: () => false, isDesktopInstall: () => false, isSsoAuthMode: () => false, s3Client: null, R2_BUCKET_NAME: "" }));
vi.mock("../../lib/cloud-capability.js", () => ({ activeCloudCapabilities: async () => (name: string) => name !== "flowcharts" || fixture.withFlowcharts }));
vi.mock("../../lib/file-notifications.js", () => ({
  notifyFileTrash: async (type: string, feature: string, file: { title?: string; name?: string }) => { fixture.sent.push(`${type} ${feature} ${file.name ?? file.title}`); return []; },
  notifyFileMoved: async () => [],
}));

import { softDeleteProject } from "../projects/service.js";
import { deleteItems, restoreItems, undoRestore } from "./actions.js";
import { listTrash } from "./list.js";

const enabled = process.env.TEAM_ACCESS_INTEGRATION === "1";
const schema = `test_trash_${randomUUID().replaceAll("-", "")}`;
const [ann, ben, mia, teamA, teamB] = Array.from({ length: 5 }, () => randomUUID());
const DAY = 24 * 60 * 60 * 1000;
let pool: pg.Pool;
let created = false;

const inTeam = <T>(run: () => Promise<T>, teamId = teamA) => runWithTeamScope({ mode: "team", teamId }, run);
const personal = <T>(run: () => Promise<T>) => runWithTeamScope({ mode: "personal", teamId: null }, run);
const project = (name: string, userId: string, teamId: string | null = teamA, rest = {}) => fixture.db.project.create({ data: { name, userId, teamId, ...rest } });
const note = (title: string, userId: string, projectId: number | null, deletedAt: Date | null = null) =>
  fixture.db.note.create({ data: { uid: randomUUID(), title, userId, projectId, isDeleted: deletedAt !== null, deletedAt } });
const state = async () => Object.fromEntries((await fixture.db.note.findMany()).map((row: any) => [row.title, row.deletedAt?.getTime() ?? null]));
const earlier = new Date("2026-12-20T03:00:00.123Z");

/** Needs a disposable localhost PostgreSQL; run with TEAM_ACCESS_INTEGRATION=1. Set PRISMA_PG_LOCAL_CLIENT to use a client generated elsewhere. */
/** What Empty Trash sends: everything that the page shows as the user's own. */
const ownOf = (items: Array<{ type: any; id: number; lock: string | null }>) => items.filter((item) => item.lock === null).map(({ type, id }) => ({ type, id }));

describe.skipIf(!enabled)("ERD-014.22 Trash with a Manager, a member, a stranger and two Teams in an isolated PostgreSQL schema", () => {
  beforeAll(async () => {
    dotenv.config({ quiet: true });
    const url = new URL(process.env.DATABASE_URL || "");
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname)) throw new Error("Trash tests require a localhost disposable schema.");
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
    for (const [id, name] of [[ann, "Ann"], [ben, "Ben"], [mia, "Mia"]]) await db.user.create({ data: { id, email: `${name}@example.test`, name, password: "fixture-only" } });
  }, 60000);

  beforeEach(async () => {
    const { db } = fixture;
    for (const table of ["note", "flowchart", "drawing", "diagram", "project", "teamMember", "team"]) await db[table].deleteMany();
    fixture.sent = [];
    fixture.withFlowcharts = true;
    delete process.env.TRASH_RETENTION_DAYS;
    for (const id of [teamA, teamB]) await db.team.create({ data: { id, name: id, status: "active", updatedAt: new Date(Date.now() - 90 * DAY) } });
    for (const [teamId, userId, role] of [[teamA, ann, "staff"], [teamA, mia, "manager"], [teamB, ben, "staff"]]) await db.teamMember.create({ data: { teamId, userId, role, status: "active" } });
  });

  afterAll(async () => {
    if (created) await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
    await fixture.db?.$disconnect();
    await pool?.end();
  });

  it("lists a Project as one item with its files, and a file deleted before it as its own", async () => {
    const shop = await project("Shop", ann);
    await note("Plan", ann, shop.id);
    await note("Old", ann, shop.id, earlier);
    await fixture.db.diagram.create({ data: { uid: randomUUID(), name: "Schema", userId: ann, projectId: shop.id } });
    await note("Of Mia", mia, (await project("Cashier", mia)).id, new Date(earlier.getTime() - DAY));
    expect(await inTeam(() => softDeleteProject(shop.id, ann))).toEqual({ success: true });

    const { items, retentionDays } = await inTeam(() => listTrash(ann));
    expect(retentionDays).toBe(0);
    expect(items.map(({ type, name, lock, deletedBy, projectName, isProjectInTrash, allFileCount, files }) => ({ type, name, lock, deletedBy, projectName, isProjectInTrash, allFileCount, files: files?.map((file) => `${file.type} ${file.name}`) }))).toEqual([
      { type: "project", name: "Shop", lock: null, deletedBy: "Ann", projectName: null, isProjectInTrash: false, allFileCount: 3, files: ["notes Plan", "erd Schema"] },
      { type: "notes", name: "Old", lock: null, deletedBy: "Ann", projectName: "Shop", isProjectInTrash: true, allFileCount: undefined, files: undefined },
      { type: "notes", name: "Of Mia", lock: "creator", deletedBy: "Mia", projectName: "Cashier", isProjectInTrash: false, allFileCount: undefined, files: undefined },
    ]);
    expect(items[1].deletedAt).toEqual(earlier);

    // A Manager sees the same list and can do no more with it than anybody else.
    expect((await inTeam(() => listTrash(mia))).items.map((item) => item.lock)).toEqual(["creator", "creator", null]);
    expect((await inTeam(() => listTrash(ben), teamB)).items).toEqual([]);
    expect((await personal(() => listTrash(ann))).items).toEqual([]);
  });

  it("restores a Project with only the files that went with it, and Undo puts back the same ones", async () => {
    const shop = await project("Shop", ann);
    await note("Plan", ann, shop.id);
    await note("Old", ann, shop.id, earlier);
    await inTeam(() => softDeleteProject(shop.id, ann));
    const before = await state();

    const result = await inTeam(() => restoreItems(ann, [{ type: "project", id: shop.id }], false));
    expect(result.failed).toEqual([]);
    expect(await state()).toEqual({ Plan: null, Old: earlier.getTime() });
    expect(result.undo).toHaveLength(2);

    expect(await inTeam(() => undoRestore(mia, result.undo))).toBe(false);
    expect(await inTeam(() => undoRestore(ann, result.undo))).toBe(true);
    expect(await state()).toEqual(before);
    expect((await fixture.db.project.findFirst({ where: { id: shop.id } })).deletedAt.getTime()).toBe(before.Plan);
    // A second click changes nothing.
    expect(await inTeam(() => undoRestore(ann, result.undo))).toBe(false);
    expect(fixture.sent).toEqual([]);
  });

  it("does not undo a restore when a file was added to the Project since", async () => {
    const shop = await project("Shop", ann);
    await note("Plan", ann, shop.id);
    await inTeam(() => softDeleteProject(shop.id, ann));
    const { undo } = await inTeam(() => restoreItems(ann, [{ type: "project", id: shop.id }], false));
    await note("New", ann, shop.id);
    expect(await inTeam(() => undoRestore(ann, undo))).toBe(false);
    expect(await state()).toEqual({ Plan: null, New: null });
    expect((await fixture.db.project.findFirst({ where: { id: shop.id } })).isDeleted).toBe(false);
  });

  it("asks before it brings back the Project of a file, and then brings back no other file", async () => {
    const shop = await project("Shop", ann);
    const plan = await note("Plan", ann, shop.id);
    await note("Needs", ann, shop.id);
    await inTeam(() => softDeleteProject(shop.id, ann));
    const before = await state();
    const item = { type: "notes" as const, id: plan.id };

    const asked = await inTeam(() => restoreItems(ann, [item], false));
    expect(asked).toMatchObject({ restored: [], undo: [], failed: [{ ...item, reason: "project_in_trash" }] });
    expect(await state()).toEqual(before);

    const both = await inTeam(() => restoreItems(ann, [item], true));
    expect(both).toMatchObject({ restored: [item], failed: [] });
    expect(await state()).toEqual({ Plan: null, Needs: before.Needs });
    // The other file is an item of its own now.
    expect((await inTeam(() => listTrash(ann))).items.map((entry) => [entry.name, entry.isProjectInTrash])).toEqual([["Needs", false]]);
    expect(await inTeam(() => undoRestore(ann, both.undo))).toBe(true);
    expect(await state()).toEqual(before);
    expect((await inTeam(() => listTrash(ann))).items.map((entry) => entry.files?.length)).toEqual([2]);
  });

  it("sends the notice of a single restore and its Undo, and none for several items", async () => {
    const shop = await project("Shop", ann);
    const [one, two] = [await note("One", ann, shop.id, earlier), await note("Two", ann, shop.id, earlier)];
    const { undo } = await inTeam(() => restoreItems(ann, [{ type: "notes", id: one.id }], false));
    await inTeam(() => undoRestore(ann, undo));
    expect(fixture.sent).toEqual(["file.restored note One", "file.deleted note One"]);
    const several = await inTeam(() => restoreItems(ann, [{ type: "notes", id: one.id }, { type: "notes", id: two.id }], false));
    await inTeam(() => undoRestore(ann, several.undo));
    expect(fixture.sent).toHaveLength(2);
  });

  it("answers the same for what belongs to somebody else, to another workspace and to nobody", async () => {
    const shop = await project("Shop", ann);
    const foreign = await project("Foreign", mia, teamA, { isDeleted: true, deletedAt: earlier });
    const otherTeam = await project("Other", ben, teamB, { isDeleted: true, deletedAt: earlier });
    const refused = [
      { type: "notes" as const, id: (await note("Of Mia", mia, shop.id, earlier)).id },
      { type: "notes" as const, id: (await note("Of Ben", ben, otherTeam.id, earlier)).id },
      { type: "notes" as const, id: (await note("Personal", ann, null, earlier)).id },
      { type: "notes" as const, id: (await note("Active", ann, shop.id)).id },
      { type: "notes" as const, id: 999999 },
      { type: "project" as const, id: foreign.id },
      { type: "project" as const, id: otherTeam.id },
      { type: "project" as const, id: 999999 },
    ];
    const mine = { type: "notes" as const, id: (await note("Mine", ann, shop.id, earlier)).id };
    const before = await state();
    const notFound = refused.map((item) => ({ ...item, reason: "not_found" }));

    expect((await inTeam(() => restoreItems(ann, refused, true))).failed.map(({ message: _message, ...rest }) => rest)).toEqual(expect.arrayContaining(notFound));
    expect((await inTeam(() => restoreItems(ann, refused, true))).undo).toEqual([]);
    expect(await state()).toEqual(before);
    for (const item of refused) expect(await inTeam(() => undoRestore(ann, [{ ...item, deletedAt: earlier }]))).toBe(item.id === refused[3].id && item.type === "notes");
    await fixture.db.note.update({ where: { id: refused[3].id }, data: { isDeleted: false, deletedAt: null } });

    const outcome = await inTeam(() => deleteItems(ann, [...refused, mine]));
    expect(outcome.deleted).toEqual([mine]);
    expect(outcome.failed).toEqual(expect.arrayContaining(notFound));
    const { Mine: _mine, ...rest } = before;
    expect(await state()).toEqual(rest);
  });

  it("empties only the user's own items of this workspace, and nothing that came after the list", async () => {
    const shop = await project("Shop", ann);
    await note("Mine", ann, shop.id, earlier);
    await note("Of Mia", mia, shop.id, earlier);
    await note("Personal", ann, null, earlier);
    await note("In the other Team", ann, (await project("Other", ann, teamB)).id, earlier);
    await note("Active", ann, shop.id);
    const gone = await project("Gone", ann);
    await note("Inside", ann, gone.id);
    await inTeam(() => softDeleteProject(gone.id, ann));
    fixture.withFlowcharts = false;
    const shown = ownOf((await inTeam(() => listTrash(ann))).items);
    // Undo in another tab gives an item its old moment back, so the moment cannot say what the user has seen.
    await note("Later", ann, shop.id, new Date(earlier.getTime() - 1000));
    await fixture.db.flowchart.create({ data: { uid: randomUUID(), title: "Not in the plan", userId: ann, projectId: shop.id, isDeleted: true, deletedAt: earlier } });

    const outcome = await inTeam(() => deleteItems(ann, shown));
    expect(outcome.failed).toEqual([]);
    expect(outcome.deleted).toHaveLength(2);
    expect(Object.keys(await state()).sort()).toEqual(["Active", "In the other Team", "Later", "Of Mia", "Personal"]);
    expect(await fixture.db.project.findFirst({ where: { id: gone.id } })).toBeNull();
    expect(await fixture.db.flowchart.count()).toBe(1);
  });

  it("names an item that fails and deletes the others", async () => {
    const held = await project("Held", ann, teamA, { isDeleted: true, deletedAt: earlier });
    await note("Of Mia", mia, held.id, earlier);
    const mine = await note("Mine", ann, (await project("Shop", ann)).id, earlier);
    expect((await inTeam(() => listTrash(ann))).items.find((item) => item.type === "project")?.lock).toBe("member_files");
    const outcome = await inTeam(() => deleteItems(ann, [{ type: "project", id: held.id }, { type: "notes", id: mine.id }]));
    expect(outcome.deleted).toEqual([{ type: "notes", id: mine.id }]);
    expect(outcome.failed).toMatchObject([{ type: "project", id: held.id, reason: "refused", message: expect.stringContaining("other members' files") }]);
    expect(await state()).toEqual({ "Of Mia": earlier.getTime() });
  });

  it("locks the files of a member whom a Manager limited to their Project (COL-007)", async () => {
    const shop = await project("Shop", ann);
    const plan = await note("Plan", ann, shop.id, earlier);
    await fixture.db.projectAccessGrant.create({ data: { projectId: shop.id, userId: ann, role: "viewer", grantedBy: mia } });
    expect((await inTeam(() => listTrash(ann))).items[0].lock).toBe("view_only");
    expect((await inTeam(() => deleteItems(ann, [{ type: "notes", id: plan.id }]))).failed).toHaveLength(1);
    expect(ownOf((await inTeam(() => listTrash(ann))).items)).toEqual([]);
  });

  /** Restores a row in a second connection that commits only when the delete has already looked the item up. */
  const restoredMeanwhile = async <T>(table: "diagrams" | "projects", id: number, run: () => Promise<T>): Promise<T> => {
    const other = await pool.connect();
    try {
      await other.query("BEGIN");
      await other.query(`UPDATE "${schema}"."${table}" SET "is_deleted" = false, "deleted_at" = NULL WHERE "id" = $1`, [id]);
      const answer = run();
      await new Promise((resolve) => setTimeout(resolve, 700));
      await other.query("COMMIT");
      return await answer;
    } finally { other.release(); }
  };

  it("keeps an ERD with its tables when it is restored while it is being deleted", async () => {
    const shop = await project("Shop", ann);
    const erd = await fixture.db.diagram.create({ data: { uid: randomUUID(), name: "Schema", userId: ann, projectId: shop.id, isDeleted: true, deletedAt: earlier } });
    await fixture.db.entity.create({ data: { id: randomUUID(), name: "orders", x: 0, y: 0, diagramId: erd.id } });
    const item = { type: "erd" as const, id: erd.id };
    expect(await restoredMeanwhile("diagrams", erd.id, () => inTeam(() => deleteItems(ann, [item])))).toEqual({ deleted: [], failed: [{ ...item, reason: "not_found" }] });
    expect([await fixture.db.diagram.count({ where: { id: erd.id, isDeleted: false } }), await fixture.db.entity.count({ where: { diagramId: erd.id } })]).toEqual([1, 1]);
  });

  it("keeps a Project with its files when it is restored while it is being deleted", async () => {
    const shop = await project("Shop", ann, teamA, { isDeleted: true, deletedAt: earlier });
    await note("Plan", ann, shop.id, earlier);
    const item = { type: "project" as const, id: shop.id };
    expect(await restoredMeanwhile("projects", shop.id, () => inTeam(() => deleteItems(ann, [item])))).toEqual({ deleted: [], failed: [{ ...item, reason: "not_found" }] });
    expect(await fixture.db.project.count({ where: { id: shop.id, isDeleted: false } })).toBe(1);
    expect(Object.keys(await state())).toEqual(["Plan"]);
  });

  it("says that an item is gone when only the cleanup of its versions fails", async () => {
    const shop = await project("Shop", ann);
    const plan = await note("Plan", ann, shop.id, earlier);
    const erd = await fixture.db.diagram.create({ data: { uid: randomUUID(), name: "Schema", userId: ann, projectId: shop.id, isDeleted: true, deletedAt: earlier } });
    const gone = await project("Gone", ann, teamA, { isDeleted: true, deletedAt: earlier });
    await note("Inside", ann, gone.id, earlier);
    const items = [{ type: "notes" as const, id: plan.id }, { type: "erd" as const, id: erd.id }, { type: "project" as const, id: gone.id }];
    const cleanup = vi.spyOn(fixture.db.entityChange, "deleteMany").mockRejectedValue(new Error("no connection"));
    const outcome = await inTeam(() => deleteItems(ann, items));
    expect(cleanup).toHaveBeenCalledTimes(3);
    cleanup.mockRestore();
    expect(outcome).toEqual({ deleted: items, failed: [] });
    expect([await state(), await fixture.db.diagram.count(), await fixture.db.project.count()]).toEqual([{}, 0, 1]);
  });

  it("takes the day of deletion from the server, with the extra days of a Team that became active again", async () => {
    await note("Team", ann, (await project("Shop", ann)).id, earlier);
    await note("Personal", ann, null, earlier);
    process.env.TRASH_RETENTION_DAYS = "30";
    const date = async (run: typeof personal) => (await run(() => listTrash(ann))).items[0].deletedForeverOn;
    expect((await personal(() => listTrash(ann))).retentionDays).toBe(30);
    expect(await date(personal)).toEqual(new Date(earlier.getTime() + 30 * DAY));
    expect(await date(inTeam)).toEqual(new Date(earlier.getTime() + 30 * DAY));
    const activeAgain = new Date(earlier.getTime() + 28 * DAY);
    await fixture.db.team.update({ where: { id: teamA }, data: { updatedAt: activeAgain } });
    expect(await date(inTeam)).toEqual(new Date(activeAgain.getTime() + 7 * DAY));
  });
});
