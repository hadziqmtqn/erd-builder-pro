import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import path from "node:path";
import dotenv from "dotenv";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ db: null as any }));
vi.mock("../lib/prisma.js", () => ({ get prisma() { return fixture.db; } }));
vi.mock("../lib/config.js", async (original) => ({
  ...(await original<typeof import("../lib/config.js")>()),
  isLocalPostgres: () => true,
  isDesktopMode: () => false,
  isSsoAuthMode: () => false,
  useLocalAuth: () => true,
}));
// Team access is the Team's own status here; license and integrity checks have their own tests.
vi.mock("../routes/teams/service.js", () => ({
  canAccessTeam: async (teamId: string) => (await fixture.db.team.findUnique({ where: { id: teamId } }))?.status === "active",
  canUserLogin: async () => ({ allowed: true }),
}));
vi.mock("../lib/db-connectors/registry.js", () => ({ fetchSchema: vi.fn(), testConnection: vi.fn() }));

const enabled = process.env.TEAM_ACCESS_INTEGRATION === "1";
const schema = `test_mcp_write_${randomUUID().replaceAll("-", "")}`;
const id = () => randomUUID();
const users = { creator: id(), editor: id(), viewer: id(), outsider: id() };
const teamId = id();
const otherTeamId = id();
let pool: pg.Pool;
let created = false;
let publicWrite: typeof import("./public-write.js");
let writeTools: typeof import("./write-tools.js");
let proposals: typeof import("./proposals.js");
let project: any, note: any, ownNote: any;

type Tool = (args: any) => Promise<{ content: Array<{ text: string }> }>;

/** A Public MCP server for one user and OAuth client, as public-router builds it per request. */
function agentFor(userId: string, clientId = "client-a") {
  const tools: Record<string, Tool> = {};
  const server = {
    registerTool: (name: string, _config: unknown, cb: Tool) => { tools[name] = cb; },
    // A spoofed client name must never become the grant key on the Web App.
    server: { getClientVersion: () => ({ name: "spoofed-name" }) },
  };
  writeTools.registerWriteTools(server, publicWrite.publicWriteContext(userId, clientId, async () => "Agent A", new URL("https://app.example.test/")));
  const call = async (name: string, args: any) => JSON.parse((await tools[name](args)).content[0].text);
  return { call };
}

/** Needs a disposable localhost PostgreSQL schema; run with TEAM_ACCESS_INTEGRATION=1 (see projects/access.integration.test.ts). */
describe.skipIf(!enabled)("ERD-009 Public MCP writes in an isolated PostgreSQL schema", () => {
  beforeAll(async () => {
    dotenv.config({ quiet: true });
    const url = new URL(process.env.DATABASE_URL || "");
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname)) throw new Error("MCP write tests require a localhost disposable schema.");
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
    // search_path keeps the raw proposal tables inside the disposable schema too.
    fixture.db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString(), max: 4, options: `-c search_path=${schema}` }, { schema }) });
    [publicWrite, writeTools, proposals] = await Promise.all([import("./public-write.js"), import("./write-tools.js"), import("./proposals.js")]);
  }, 30000);

  beforeEach(async () => {
    const db = fixture.db;
    await proposals.ensureProposalTables();
    await db.$executeRawUnsafe(`DELETE FROM "mcp_proposals"`);
    await db.$executeRawUnsafe(`DELETE FROM "mcp_client_grants"`);
    for (const model of ["projectAccessGrant", "note", "flowchart", "diagram", "project", "teamMember", "team", "user"]) await db[model].deleteMany();
    for (const [name, userId] of Object.entries(users)) await db.user.create({ data: { id: userId, email: `${name}@example.test`, name, password: "fixture-only" } });
    await db.team.create({ data: { id: teamId, name: "Gudang", status: "active" } });
    await db.team.create({ data: { id: otherTeamId, name: "Other", status: "active" } });
    for (const [team, userId] of [[teamId, users.creator], [teamId, users.editor], [teamId, users.viewer], [otherTeamId, users.outsider]]) {
      await db.teamMember.create({ data: { teamId: team, userId, role: "staff", status: "active" } });
    }
    project = await db.project.create({ data: { name: "Shared", uid: id(), teamId, userId: users.creator } });
    await db.projectAccessGrant.create({ data: { projectId: project.id, userId: users.editor, role: "editor" } });
    await db.projectAccessGrant.create({ data: { projectId: project.id, userId: users.viewer, role: "viewer" } });
    note = await db.note.create({ data: { projectId: project.id, userId: users.creator, uid: id(), title: "Spec", content: "<p>Hello</p>" } });
    ownNote = await db.note.create({ data: { projectId: project.id, userId: users.editor, uid: id(), title: "Mine", content: "<p>Mine</p>" } });
  });

  afterAll(async () => {
    if (created) await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
    await fixture.db?.$disconnect();
    await pool?.end();
  });

  const grantFiles = (userId: string, clientId = "client-a") => fixture.db.$executeRawUnsafe(
    `INSERT INTO "mcp_client_grants" ("user_id", "client_name", "category", "created_at") VALUES ($1, $2, 'files', $3)`,
    userId, clientId, new Date().toISOString(),
  );

  it("lists Personal and the user's own active Teams only", async () => {
    const { workspaces } = await publicWrite.listPublicWorkspaces(users.editor);
    expect(workspaces.map((item: any) => item.workspace)).toEqual(["personal", teamId]);
    expect((await publicWrite.listPublicWorkspaces(users.outsider)).workspaces.map((item: any) => item.workspace)).toEqual(["personal", otherTeamId]);
  });

  it("answers another Team, a locked Team, and a Viewer's edit as not found", async () => {
    const change = { op: "update_note", uid: note.uid, markdown: "More" };
    await expect(agentFor(users.outsider).call("workspace_propose_changes", { workspace: teamId, summary: "x", changes: [change] }))
      .rejects.toThrow("Workspace not found");
    await expect(agentFor(users.viewer).call("workspace_propose_changes", { workspace: teamId, summary: "x", changes: [change] }))
      .rejects.toThrow(`Note ${note.uid} not found`);
    // In Personal the Team's Note does not exist at all.
    await expect(agentFor(users.editor).call("workspace_propose_changes", { summary: "x", changes: [change] }))
      .rejects.toThrow(`Note ${note.uid} not found`);
    await fixture.db.team.update({ where: { id: teamId }, data: { status: "inactive" } });
    await expect(agentFor(users.editor).call("workspace_propose_changes", { workspace: teamId, summary: "x", changes: [change] }))
      .rejects.toThrow("Workspace not found");
  });

  it("lets an Editor propose on a teammate's Note but only ever Allow once", async () => {
    await grantFiles(users.editor);
    const result = await agentFor(users.editor).call("workspace_propose_changes", {
      workspace: teamId, summary: "Add a section", changes: [{ op: "update_note", uid: note.uid, markdown: "## More" }],
    });
    expect(result.status).toBe("pending");
    expect(result.approval_url).toBe(`https://app.example.test/mcp/approvals/${result.proposal_id}`);
    const row = await proposals.getProposal(result.proposal_id, users.editor);
    expect(row?.team_id).toBe(teamId);
    expect(row?.client_name).toBe("client-a");
    expect(JSON.parse(row!.scope).onceOnly).toEqual(['Note "Spec" was created by another Team member.']);
    expect(await proposals.decideProposal(result.proposal_id, users.editor, "always_allow")).toMatchObject({ onceOnly: true });
  });

  it("asks once for a new Team Project and needs a Project for every new Team file", async () => {
    const agent = agentFor(users.editor);
    const created = await agent.call("workspace_propose_changes", { workspace: teamId, summary: "x", changes: [{ op: "create_project", name: "Kasir" }] });
    expect(JSON.parse((await proposals.getProposal(created.proposal_id, users.editor))!.scope).onceOnly).toEqual(['Creates Team Project "Kasir", which every Team member sees.']);
    await expect(agent.call("workspace_propose_changes", { workspace: teamId, summary: "x", changes: [{ op: "create_note", title: "Loose" }] }))
      .rejects.toThrow("create_note needs project_uid or project_name");
  });

  it("applies Always allow to the user's own Team file, only for the client that proposed it", async () => {
    await grantFiles(users.editor);
    const result = await agentFor(users.editor).call("workspace_propose_changes", {
      workspace: teamId, summary: "Append", changes: [{ op: "update_note", uid: ownNote.uid, markdown: "Added" }],
    });
    expect(result.status).toBe("approved");
    await expect(agentFor(users.editor, "client-b").call("workspace_apply_proposal", { proposal_id: result.proposal_id, wait_seconds: 0 }))
      .rejects.toThrow("Proposal not found");
    const applied = await agentFor(users.editor).call("workspace_apply_proposal", { proposal_id: result.proposal_id, wait_seconds: 0 });
    expect(applied).toMatchObject({ status: "applied", approved_by: "always" });
    expect((await fixture.db.note.findUnique({ where: { id: ownNote.id } })).content).toContain("Added");
  });

  it("creates a new file inside a Team Project after approval", async () => {
    const agent = agentFor(users.editor);
    const result = await agent.call("workspace_propose_changes", {
      workspace: teamId, summary: "New note", changes: [{ op: "create_note", title: "Rilis", markdown: "Catatan", project_uid: project.uid }],
    });
    await proposals.decideProposal(result.proposal_id, users.editor, "allow_once");
    const applied = await agent.call("workspace_apply_proposal", { proposal_id: result.proposal_id, wait_seconds: 0 });
    expect(applied.status).toBe("applied");
    const createdNote = await fixture.db.note.findFirst({ where: { title: "Rilis" } });
    expect(createdNote).toMatchObject({ projectId: project.id, userId: users.editor });
  });

  it("stops an approved write when the Team is locked before apply", async () => {
    const agent = agentFor(users.editor);
    const result = await agent.call("workspace_propose_changes", {
      workspace: teamId, summary: "Append", changes: [{ op: "update_note", uid: ownNote.uid, markdown: "Late" }],
    });
    await proposals.decideProposal(result.proposal_id, users.editor, "allow_once");
    await fixture.db.team.update({ where: { id: teamId }, data: { status: "inactive" } });
    await expect(agent.call("workspace_apply_proposal", { proposal_id: result.proposal_id, wait_seconds: 0 })).rejects.toThrow("Workspace not found");
    expect((await fixture.db.note.findUnique({ where: { id: ownNote.id } })).content).not.toContain("Late");
    expect((await proposals.getProposal(result.proposal_id, users.editor))?.status).toBe("approved");
  });
});
