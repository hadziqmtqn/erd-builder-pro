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
    fixture.db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString(), max: 4 }, { schema }) });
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
});
