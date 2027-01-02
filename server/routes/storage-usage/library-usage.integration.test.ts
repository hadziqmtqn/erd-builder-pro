import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import dotenv from "dotenv";
import express from "express";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { runWithTeamScope } from "../../lib/team-scope.js";

const fixture = vi.hoisted(() => ({ db: null as any }));
vi.mock("../../lib/prisma.js", () => ({ get prisma() { return fixture.db; } }));
vi.mock("../../lib/config.js", () => ({ isLocalPostgres: () => true, isDesktopMode: () => false, isSsoAuthMode: () => true, useLocalAuth: () => true, getSsoConfig: () => ({ issuerUrl: "https://sso.example.test" }) }));
// The session is a header here; membership and scope are checked like the real middleware does.
vi.mock("../../lib/middleware.js", () => ({
  authenticate: async (req: any, res: any, next: () => void) => {
    const userId = String(req.headers["x-test-user"]);
    const teamId = req.headers["x-team-id"];
    if (teamId && !await fixture.db.teamMember.findFirst({ where: { teamId, userId, status: "active", team: { status: "active" } } })) {
      return res.status(404).json({ error: "Resource not found" });
    }
    req.user = { id: userId };
    runWithTeamScope(teamId ? { mode: "team", teamId } : { mode: "personal", teamId: null }, next);
  },
}));

const enabled = process.env.STORAGE_USAGE_INTEGRATION === "1";
const schema = `test_library_usage_${randomUUID().replaceAll("-", "")}`;
const id = () => randomUUID();
const users = { member: id(), colleague: id(), outsider: id() };
const teamId = id();
const otherTeamId = id();
const key = `erd-builder-pro/team/org-${teamId}/notes/shared.png`;
const image = `<img src="/api/serve/${key}">`;
const SECRET = "Secret plan of somebody else";
let pool: pg.Pool;
let created = false;
let server: Server;
let baseUrl = "";
let project: any, otherProject: any;

async function call(method: "GET" | "DELETE", options: { userId?: string; team?: string | null; key?: string } = {}) {
  const { userId = users.member, team = teamId, key: asked = key } = options;
  const response = await fetch(`${baseUrl}/api/library${method === "GET" ? `/usage?key=${encodeURIComponent(asked)}` : ""}`, {
    method,
    headers: { "x-test-user": userId, "content-type": "application/json", ...(team ? { "x-team-id": team } : {}) },
    ...(method === "DELETE" ? { body: JSON.stringify({ key: asked }) } : {}),
  });
  const text = await response.text();
  return { status: response.status, text, body: JSON.parse(text) };
}
async function ask(method: string, path: string, { userId = users.member, team = teamId as string | null, body = undefined as object | undefined } = {}) {
  const response = await fetch(`${baseUrl}/api${path}`, { method, headers: { "x-test-user": userId, "content-type": "application/json", ...(team ? { "x-team-id": team } : {}) }, body: body && JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, text, body: JSON.parse(text) };
}
const HOUR = 60 * 60 * 1000;
/** An image that is old enough for its file to have been saved. */
const image2 = (name: string, data: Record<string, unknown> = {}) => fixture.db.storageObject.create({
  data: { key: keyOf(name), scopeType: "team", scopeId: teamId, uploadedBy: users.member, feature: "notes", mimeType: "image/webp", bytes: 10, status: "committed", createdAt: new Date(Date.now() - HOUR), ...data },
});
const keyOf = (name: string) => `erd-builder-pro/team/org-${teamId}/notes/${name}`;
const showing = (...names: string[]) => names.map((name) => `<img src="/api/serve/${keyOf(name)}">`).join("");
const makeManager = (userId: string) => fixture.db.teamMember.updateMany({ where: { teamId, userId }, data: { role: "manager" } });
const names = (answer: { body: any }) => answer.body.items.map((item: any) => item.key.split("/").pop());
const note = (data: Record<string, unknown>) => fixture.db.note.create({ data: { uid: id(), content: `<p>x</p>${image}`, ...data } });
const storeObject = (objectKey: string, scopeType: "team" | "user", scopeId: string) =>
  fixture.db.storageObject.create({ data: { key: objectKey, scopeType, scopeId, uploadedBy: users.member, feature: "notes", mimeType: "image/png", bytes: 10, status: "committed" } });

/** Needs a disposable localhost PostgreSQL schema; run with STORAGE_USAGE_INTEGRATION=1 and PRISMA_PG_LOCAL_CLIENT. */
describe.skipIf(!enabled)("Library usage names only files of the active workspace", () => {
  beforeAll(async () => {
    dotenv.config({ quiet: true });
    const url = new URL(process.env.DATABASE_URL || "");
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname)) throw new Error("Library tests require a localhost disposable schema.");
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
    fixture.db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString(), max: 4, options: `-c search_path=${schema}` }, { schema }) });
    const app = express().use(express.json()).use("/api", (await import("./index.js")).default);
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 30000);

  beforeEach(async () => {
    const db = fixture.db;
    for (const model of ["storageObject", "entityChange", "note", "drawing", "project", "teamMember", "team", "user"]) await db[model].deleteMany();
    for (const [name, userId] of Object.entries(users)) await db.user.create({ data: { id: userId, email: `${name}@example.test`, name, password: "fixture-only" } });
    for (const [team, name] of [[teamId, "Team A"], [otherTeamId, "Team B"]]) await db.team.create({ data: { id: team, name, status: "active" } });
    for (const [team, userId] of [[teamId, users.member], [teamId, users.colleague], [otherTeamId, users.outsider]]) await db.teamMember.create({ data: { teamId: team, userId, status: "active" } });
    project = await db.project.create({ data: { name: "Shared", teamId, userId: users.colleague } });
    otherProject = await db.project.create({ data: { name: "Elsewhere", teamId: otherTeamId, userId: users.outsider } });
    await storeObject(key, "team", teamId);
  });

  afterAll(async () => {
    await new Promise((resolve) => server ? server.close(resolve) : resolve(null));
    if (created) await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
    await fixture.db?.$disconnect();
    await pool?.end();
  });

  it("names the Team's own files and keeps files of other workspaces out of both answers", async () => {
    const spec = await note({ title: "Spec", projectId: project.id, userId: users.colleague });
    const sketch = await fixture.db.drawing.create({ data: { uid: id(), title: "Sketch", data: JSON.stringify({ files: { a: { dataURL: `/api/serve/${key}` } } }), projectId: project.id, userId: users.colleague, isDeleted: true, deletedAt: new Date() } });
    const hidden = [
      await note({ title: SECRET, userId: users.outsider }),
      await note({ title: SECRET, projectId: otherProject.id, userId: users.outsider }),
      // A teammate's Personal Workspace is not part of the Team either.
      await note({ title: SECRET, userId: users.colleague }),
    ];
    const documents = [
      { type: "notes", uid: spec.uid, title: "Spec", isDeleted: false },
      { type: "drawings", uid: sketch.uid, title: "Sketch", isDeleted: true },
    ];

    const usage = await call("GET");
    const refused = await call("DELETE");
    for (const { text } of [usage, refused]) {
      expect(text).not.toContain(SECRET);
      for (const { uid } of hidden) expect(text).not.toContain(uid);
    }
    expect(usage).toMatchObject({ status: 200, body: { in_use: true, documents } });
    expect(refused).toMatchObject({ status: 409, body: { code: "STORAGE_OBJECT_IN_USE", documents } });
  });

  it("still refuses the deletion when only another workspace uses the image, and answers like a revision does", async () => {
    const foreign = await note({ title: SECRET, userId: users.outsider });
    const usage = await call("GET");
    const refused = await call("DELETE");
    expect(usage.body).toEqual({ in_use: true, documents: [] });
    expect(refused).toMatchObject({ status: 409, body: { code: "STORAGE_OBJECT_IN_USE", documents: [] } });
    expect(await fixture.db.storageObject.findUnique({ where: { key } })).toMatchObject({ status: "committed", deletedAt: null });

    // An older version of a file gives the same answer, so the answer never confirms a file elsewhere.
    await fixture.db.note.delete({ where: { id: foreign.id } });
    await fixture.db.entityChange.create({ data: { entityType: "notes", entityId: "1", version: 1, changes: JSON.stringify({ snapshot: { title: SECRET, content: image } }) } });
    expect((await call("GET")).text).toBe(usage.text);
    expect((await call("DELETE")).text).toBe(refused.text);

    await fixture.db.entityChange.deleteMany();
    expect((await call("GET")).body).toEqual({ in_use: false, documents: [] });
    expect((await call("DELETE")).status).toBe(200);
  });

  it("does not let many files of another workspace push out a file the caller can open", async () => {
    for (let n = 0; n < 25; n++) await note({ title: `${SECRET} ${n}`, userId: users.outsider });
    const spec = await note({ title: "Spec", projectId: project.id, userId: users.colleague });
    expect((await call("GET")).body.documents).toEqual([{ type: "notes", uid: spec.uid, title: "Spec", isDeleted: false }]);
  });

  it("names only the caller's own personal files in the Personal Workspace, and hides a key of another workspace", async () => {
    const ownKey = `erd-builder-pro/user/${users.member}/notes/own.png`;
    const content = `<img src="/api/serve/${ownKey}">`;
    await storeObject(ownKey, "user", users.member);
    const mine = await note({ title: "Mine", content, userId: users.member });
    await note({ title: "In the Team", content, projectId: project.id, userId: users.member });
    await note({ title: SECRET, content, userId: users.outsider });
    expect((await call("GET", { team: null, key: ownKey })).body.documents).toEqual([{ type: "notes", uid: mine.uid, title: "Mine", isDeleted: false }]);

    for (const request of [{ team: null }, { userId: users.outsider, team: otherTeamId }, { key: ownKey }]) {
      expect(await call("GET", request)).toMatchObject({ status: 404, body: { error: "Resource not found" } });
      expect(await call("DELETE", request)).toMatchObject({ status: 404, body: { error: "Resource not found" } });
    }
  });

  it("sends for each image the files that use it, and names only files that the user can open here", async () => {
    await fixture.db.storageObject.deleteMany();
    const mine = await note({ title: "Plan", content: showing("a.png", "b.png"), projectId: project.id, userId: users.member });
    const colleague = await note({ title: "Spec", content: showing("a.png"), projectId: project.id, userId: users.colleague, isDeleted: true, deletedAt: new Date() });
    const hidden = [
      await note({ title: SECRET, content: showing("a.png", "c.png"), projectId: otherProject.id, userId: users.outsider }),
      await note({ title: SECRET, content: showing("a.png", "d.png"), userId: users.colleague }),
    ];
    await image2("a.png", { bytes: 50, documentUid: colleague.uid });
    await image2("b.png", { bytes: 40 });
    // Added to a file that this user cannot open, and used there only.
    await image2("c.png", { bytes: 30, documentUid: hidden[0].uid });
    await image2("d.png", { bytes: 20, documentUid: hidden[1].uid, uploadedBy: users.colleague });
    await image2("e.png", { bytes: 15, documentUid: hidden[0].uid });
    await image2("old.png", { bytes: 12 });
    await fixture.db.entityChange.create({ data: { entityType: "notes", entityId: "1", version: 1, changes: JSON.stringify({ snapshot: { content: showing("old.png") } }) } });
    await image2("new.png", { bytes: 11, createdAt: new Date() });

    const list = await ask("GET", "/library");
    expect(list.text).not.toContain(SECRET);
    for (const { uid } of hidden) expect(list.text).not.toContain(uid);
    expect(names(list)).toEqual(["a.png", "b.png", "c.png", "d.png", "e.png", "old.png", "new.png"]);
    const plan = { type: "notes", uid: mine.uid, title: "Plan", is_deleted: false };
    const spec = { type: "notes", uid: colleague.uid, title: "Spec", is_deleted: true };
    expect(list.body.items[0]).toMatchObject({ status: "in_use", files: [plan, spec], from: spec, can_delete: false });
    expect(list.body.items[1]).toMatchObject({ status: "in_use", files: [plan], from: null });
    // A file elsewhere, an older version and a new upload look the same: in use, without a name or a number.
    for (const index of [2, 3, 5, 6]) expect(list.body.items[index]).toMatchObject({ status: "in_use", files: [], from: null, can_delete: false });
    expect(list.body.items[4]).toMatchObject({ status: "unused", files: [], from: null, can_delete: true });
    expect(list.body.counts).toEqual({ all: 7, in_use: 6, unused: 1, deleted: 0, unused_bytes: 15 });

    // Looking for a hidden title finds nothing, which would also tell that it exists.
    expect((await ask("GET", `/library?q=${encodeURIComponent("secret")}`)).body).toMatchObject({ total: 0, items: [] });
    expect(names(await ask("GET", "/library?q=plan"))).toEqual(["a.png", "b.png"]);
    // A search may use what the first page found, but never what was deleted since then.
    await fixture.db.storageObject.update({ where: { key: keyOf("b.png") }, data: { status: "deleted", deletedAt: new Date() } });
    expect(names(await ask("GET", "/library?q=plan"))).toEqual(["a.png"]);
    await fixture.db.storageObject.update({ where: { key: keyOf("b.png") }, data: { status: "committed", deletedAt: null } });
    expect(names(await ask("GET", "/library?q=COLLEAGUE"))).toEqual(["d.png"]);
    expect(names(await ask("GET", "/library?tab=unused"))).toEqual(["e.png"]);
    expect((await ask("GET", "/library", { userId: users.outsider, team: otherTeamId })).body).toMatchObject({ total: 0, counts: { all: 0, deleted: 0 } });
    expect((await ask("GET", "/library", { team: null })).body).toMatchObject({ total: 0, counts: { all: 0, deleted: 0 } });
    expect((await ask("GET", "/library", { userId: users.outsider })).status).toBe(404);
    expect((await ask("GET", "/library?tab=x")).status).toBe(400);
    // Usage counts the same images.
    expect((await ask("GET", "/cloud/usage")).body).toMatchObject({ team_name: "Team A", upgrade_url: null, storage: { unused_count: 1, unused_bytes: 15 } });
  });

  it("deletes the unused images of every page, never one that is used or of another workspace, and undoes exactly that", async () => {
    await fixture.db.storageObject.deleteMany();
    await makeManager(users.colleague);
    for (let n = 0; n < 60; n++) await image2(`n${n}.png`, { uploadedBy: n % 2 ? users.member : users.colleague });
    await image2("used.png");
    // The nightly mark says unused, but a file shows it again since then.
    await image2("again.png", { unreferencedSince: new Date(Date.now() - 2 * HOUR) });
    await image2("deleted.png", { status: "deleted", deletedAt: new Date(Date.now() - HOUR) });
    await note({ title: SECRET, content: showing("used.png", "again.png"), userId: users.outsider });
    await image2("x", { key: "erd-builder-pro/team/org-other/notes/x.png", scopeId: otherTeamId });
    await image2("y", { key: `erd-builder-pro/user/${users.colleague}/notes/y.png`, scopeType: "user", scopeId: users.colleague });
    const others = { scopeId: { not: teamId } };

    expect((await ask("GET", "/library?tab=unused")).body).toMatchObject({ total: 60, can_bulk_delete: false, counts: { unused: 60, unused_bytes: 600 } });
    expect((await ask("DELETE", "/library/unused")).status).toBe(404);
    expect(await fixture.db.storageObject.count({ where: { status: "deleted" } })).toBe(1);

    const answer = await ask("DELETE", "/library/unused", { userId: users.colleague });
    expect(answer).toMatchObject({ status: 200, body: { deleted: 60, bytes: 600 } });
    expect(await fixture.db.storageObject.count({ where: { ...others, status: "committed" } })).toBe(2);
    expect((await ask("GET", "/library")).body.counts).toEqual({ all: 2, in_use: 2, unused: 0, deleted: 61, unused_bytes: 0 });
    expect((await ask("DELETE", "/library/unused", { userId: users.colleague })).body).toMatchObject({ deleted: 0, bytes: 0 });

    const undo = { deleted_at: answer.body.deleted_at };
    expect((await ask("POST", "/library/restore", { body: undo })).status).toBe(404);
    expect((await ask("POST", "/library/restore", { body: undo, userId: users.outsider, team: otherTeamId })).status).toBe(404);
    expect((await ask("POST", "/library/restore", { body: undo, userId: users.colleague })).body).toMatchObject({ restored: 60 });
    expect((await ask("GET", "/library")).body.counts).toMatchObject({ all: 62, unused: 60, deleted: 1 });
  });

  it("lets a member delete and restore only their own unused image, and lists the deleted ones apart", async () => {
    await fixture.db.storageObject.deleteMany();
    await image2("mine.png");
    await image2("theirs.png", { uploadedBy: users.colleague });
    const list = (await ask("GET", "/library")).body.items;
    expect(list.map((item: any) => [item.key, item.is_own, item.can_delete])).toEqual(expect.arrayContaining([[keyOf("mine.png"), true, true], [keyOf("theirs.png"), false, false]]));
    expect((await ask("DELETE", "/library", { body: { key: keyOf("theirs.png") } })).status).toBe(404);
    expect((await ask("DELETE", "/library", { body: { key: keyOf("mine.png") } })).status).toBe(200);
    expect(names(await ask("GET", "/library"))).toEqual(["theirs.png"]);
    expect((await ask("GET", "/library?tab=deleted")).body.items).toMatchObject([{ key: keyOf("mine.png"), status: "deleted", can_restore: true, can_delete: false }]);
    expect((await ask("GET", "/library?tab=deleted", { userId: users.colleague })).body.items).toMatchObject([{ can_restore: false }]);
    // Only who may restore a deleted image still sees it.
    for (const name of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME"]) vi.stubEnv(name, "test");
    try {
      expect((await ask("GET", "/library?tab=deleted")).body.items[0].preview_url).toContain("mine.png");
      expect((await ask("GET", "/library?tab=deleted", { userId: users.colleague })).body.items[0].preview_url).toBeNull();
    } finally { vi.unstubAllEnvs(); }
    expect((await ask("POST", "/library/restore", { body: { key: keyOf("mine.png") } })).status).toBe(200);
  });

  it("knows at once that a restored image is used, also in a search and on the next page right after the first page", async () => {
    await fixture.db.storageObject.deleteMany();
    await makeManager(users.colleague);
    const request = { userId: users.colleague };
    const deletedAt = new Date(Date.now() - 2 * HOUR);
    for (let n = 0; n < 50; n++) await image2(`n${n}.png`, { bytes: 90 });
    for (const name of ["one.png", "two.png", "three.png"]) await image2(name, { status: "deleted", deletedAt: name === "one.png" ? new Date(Date.now() - HOUR) : deletedAt });
    await note({ title: "Plan", content: showing("one.png", "two.png", "three.png"), projectId: project.id, userId: users.member });
    const used = { status: "in_use", can_delete: false, files: [{ title: "Plan" }] };
    const expectUsed = async (...expected: string[]) => {
      const search = await ask("GET", "/library?q=plan", request);
      expect(names(search).sort()).toEqual([...expected].sort());
      expect(search.body.counts).toMatchObject({ in_use: expected.length, unused: 50 });
      const next = await ask("GET", "/library?page=2", request);
      expect(names(next).sort()).toEqual([...expected].sort());
      for (const item of [...search.body.items, ...next.body.items]) expect(item).toMatchObject(used);
    };

    expect((await ask("GET", "/library", request)).body.counts).toMatchObject({ in_use: 0, unused: 50, deleted: 3 });
    expect((await ask("POST", "/library/restore", { ...request, body: { key: keyOf("one.png") } })).status).toBe(200);
    await expectUsed("one.png");
    await ask("GET", "/library", request);
    // The nightly cleanup brings an image back without a request.
    await fixture.db.storageObject.update({ where: { key: keyOf("two.png") }, data: { status: "committed", deletedAt: null } });
    await expectUsed("one.png", "two.png");
    await ask("GET", "/library", request);
    expect((await ask("POST", "/library/restore", { ...request, body: { deleted_at: deletedAt.toISOString() } })).body).toMatchObject({ restored: 1 });
    await expectUsed("one.png", "two.png", "three.png");
  });

  it("forgets what the first page found when an image was deleted or restored", async () => {
    await fixture.db.storageObject.deleteMany();
    await makeManager(users.colleague);
    const request = { userId: users.colleague };
    await image2("a.png");
    const status = async () => (await ask("GET", "/library?q=member", request)).body.items.map((item: any) => item.status);
    const putBack = (title: string) => note({ title, content: showing("a.png"), projectId: project.id, userId: users.member });

    await ask("GET", "/library", request);
    await ask("DELETE", "/library", { ...request, body: { key: keyOf("a.png") } });
    const first = await putBack("Plan");
    await ask("POST", "/library/restore", { ...request, body: { key: keyOf("a.png") } });
    expect(await status()).toEqual(["in_use"]);

    await fixture.db.note.delete({ where: { id: first.id } });
    await ask("GET", "/library", request);
    const batch = (await ask("DELETE", "/library/unused", request)).body;
    await putBack("Spec");
    await ask("POST", "/library/restore", { ...request, body: { deleted_at: batch.deleted_at } });
    expect(await status()).toEqual(["in_use"]);
  });
});
