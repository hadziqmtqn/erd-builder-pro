import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const originalDatabaseUrl = process.env.DATABASE_URL;
const tempDir = mkdtempSync(path.join(os.tmpdir(), "mcp-proposals-"));
const databasePath = path.join(tempDir, "proposals.db");
process.env.DATABASE_URL = `file:${databasePath}`;
process.env.DB_VARIANT = "sqlite";

const database = new Database(databasePath);
database.exec(readFileSync(path.resolve("scripts/schema.sql"), "utf8"));
database.close();

const { prisma } = await import("../lib/prisma.js");
const proposals = await import("./proposals.js");
const changes = await import("./changes.js");

const USER = "mcp-user";
const OTHER = "other-user";

async function propose(sessionId: string, input: Parameters<typeof changes.prepareChanges>[1], userId = USER) {
  const prepared = await changes.prepareChanges(userId, input);
  return {
    prepared,
    proposal: await proposals.createProposal({
      userId, sessionId, clientName: "test-agent", summary: "test",
      payload: prepared.prepared, preview: prepared.preview, alwaysAsk: prepared.alwaysAsk,
    }),
  };
}

async function apply(id: string, userId = USER) {
  const row = await proposals.getProposal(id, userId);
  expect(row?.status).toBe("approved");
  expect(await proposals.claimApprovedProposal(id, userId)).toBe(true);
  const outcome = await changes.applyChanges(userId, JSON.parse(row!.payload));
  await proposals.finishProposal(id, outcome.ok ? "applied" : "failed", outcome);
  return outcome;
}

describe("MCP write proposals", () => {
  beforeAll(async () => {
    await prisma!.user.create({ data: { id: USER, email: "mcp@test.local", password: "test" } });
    await prisma!.user.create({ data: { id: OTHER, email: "other@test.local", password: "test" } });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("writes nothing until the user approves, then creates a Project with a Note, Flowchart and ERD", async () => {
    const { proposal, prepared } = await propose("session-a", [
      { op: "create_project", name: "Kasir" },
      { op: "create_note", title: "Ringkasan", markdown: "# Kasir\n\n<script>alert(1)</script>\n\nFitur **utama** <img src=x onerror=alert(1)> [docs](https://example.com) [klik](javascript:alert(1))", project_name: "Kasir" },
      {
        op: "create_flowchart", title: "Alur bayar", project_name: "Kasir",
        flowchart: {
          nodes: [{ id: 1, label: "Mulai", shape: "oval" }, { id: 2, label: "Lunas?", shape: "diamond" }, { id: 3, label: "Selesai", shape: "oval" }],
          edges: [{ source: 1, target: 2 }, { source: 2, target: 3, label: "Ya" }],
        },
      },
      {
        op: "create_erd", name: "Skema kasir", project_name: "Kasir",
        dbml: "Table users {\n  id bigint [pk, increment]\n  name varchar(100)\n}\nTable order {\n  id int [pk]\n  user_id bigint [ref: > users.id]\n}",
      },
    ]);
    expect(proposal.status).toBe("pending");
    expect(prepared.alwaysAsk).toBe(true);
    const warnings = prepared.preview.flatMap(item => item.warnings);
    expect(warnings).toEqual(expect.arrayContaining([
      'Table "order" should use a plural name.',
      "Primary key order.id should be bigint.",
      'Decision "Lunas?" should have at least two outgoing paths.',
    ]));
    expect(await prisma!.project.count({ where: { userId: USER } })).toBe(0);
    expect(await proposals.claimApprovedProposal(proposal.id, USER)).toBe(false);

    await expect(proposals.decideProposal(proposal.id, OTHER, "approve")).resolves.toBeNull();
    await expect(proposals.decideProposal(proposal.id, USER, "approve")).resolves.toMatchObject({ conflict: false, status: "approved" });
    const outcome = await apply(proposal.id);
    expect(outcome).toMatchObject({ ok: true });
    expect(outcome.applied.map(item => item.op)).toEqual(["create_project", "create_note", "create_flowchart", "create_erd"]);
    for (const item of outcome.applied) expect(item.uid).toMatch(/^[0-9a-f-]{36}$/);

    const project = await prisma!.project.findFirstOrThrow({ where: { userId: USER, name: "Kasir" } });
    const note = await prisma!.note.findFirstOrThrow({ where: { userId: USER, title: "Ringkasan" } });
    expect(note.projectId).toBe(project.id);
    expect(note.content).toContain("<strong>utama</strong>");
    expect(note.content).not.toMatch(/<script|<img/);
    expect(note.content).toContain("&lt;script&gt;");
    expect(note.content).toContain('<a href="https://example.com">docs</a>');
    expect(note.content).not.toContain("javascript:");
    const flowchart = await prisma!.flowchart.findFirstOrThrow({ where: { userId: USER, title: "Alur bayar" } });
    expect(JSON.parse(flowchart.data!).nodes).toHaveLength(3);
    const diagram = await prisma!.diagram.findFirstOrThrow({ where: { userId: USER, name: "Skema kasir" } });
    expect(diagram.projectId).toBe(project.id);
    expect(await prisma!.entity.count({ where: { diagramId: diagram.id } })).toBe(2);

    // An applied proposal cannot be applied twice.
    expect(await proposals.claimApprovedProposal(proposal.id, USER)).toBe(false);
  });

  it("rejects invalid input before anything is proposed", async () => {
    await expect(changes.prepareChanges(USER, [{ op: "create_erd", name: "Bad", dbml: "Table {" }])).rejects.toThrow(/Invalid DBML/);
    await expect(changes.prepareChanges(USER, [{ op: "create_note", title: "X", markdown: "", project_name: "Missing" }]))
      .rejects.toThrow(/must match a create_project/);
    await expect(changes.prepareChanges(OTHER, [{ op: "update_note", uid: "1", markdown: "x", mode: "append" }])).rejects.toThrow(/not found/);
  });

  it("keeps a rejected proposal unwritten and refuses a second decision", async () => {
    const { proposal } = await propose("session-b", [{ op: "create_note", title: "Ditolak", markdown: "x" }]);
    await expect(proposals.decideProposal(proposal.id, USER, "reject")).resolves.toMatchObject({ status: "rejected" });
    await expect(proposals.decideProposal(proposal.id, USER, "approve")).resolves.toMatchObject({ conflict: true, status: "rejected" });
    expect(await proposals.claimApprovedProposal(proposal.id, USER)).toBe(false);
    expect(await prisma!.note.count({ where: { title: "Ditolak" } })).toBe(0);
  });

  it("expires an undecided proposal", async () => {
    const { proposal } = await propose("session-c", [{ op: "create_note", title: "Lama", markdown: "x" }]);
    await prisma!.$executeRaw`UPDATE "mcp_proposals" SET "expires_at" = ${new Date(Date.now() - 1000).toISOString()} WHERE "id" = ${proposal.id}`;
    expect((await proposals.getProposal(proposal.id, USER))?.status).toBe("expired");
    await expect(proposals.decideProposal(proposal.id, USER, "approve")).resolves.toMatchObject({ conflict: true, status: "expired" });
  });

  it("lets a session allowance approve later file changes but never a new Project", async () => {
    const first = await propose("session-d", [{ op: "create_note", title: "Sesi 1", markdown: "satu" }]);
    expect(first.proposal.status).toBe("pending");
    await proposals.decideProposal(first.proposal.id, USER, "approve_session");
    await apply(first.proposal.id);

    const note = await prisma!.note.findFirstOrThrow({ where: { title: "Sesi 1" } });
    const second = await propose("session-d", [{ op: "update_note", uid: note.uid!, markdown: "dua", mode: "append" }]);
    expect(second.proposal.status).toBe("approved");
    expect((await proposals.getProposal(second.proposal.id, USER))?.approved_by).toBe("session");
    await apply(second.proposal.id);
    expect((await prisma!.note.findUniqueOrThrow({ where: { id: note.id } })).content).toMatch(/satu.*dua/s);

    const project = await propose("session-d", [{ op: "create_project", name: "Butuh izin" }]);
    expect(project.proposal.status).toBe("pending");
    const otherSession = await propose("session-e", [{ op: "create_note", title: "Sesi lain", markdown: "x" }]);
    expect(otherSession.proposal.status).toBe("pending");

    expect(await proposals.listSessionGrants(USER)).toHaveLength(1);
    await proposals.revokeSessionGrants(USER);
    const afterRevoke = await propose("session-d", [{ op: "create_note", title: "Setelah cabut", markdown: "x" }]);
    expect(afterRevoke.proposal.status).toBe("pending");
  });

  it("refuses an edit when the Note changed after the proposal", async () => {
    await changes.applyChanges(USER, (await changes.prepareChanges(USER, [{ op: "create_note", title: "Konflik", markdown: "awal" }])).prepared);
    const note = await prisma!.note.findFirstOrThrow({ where: { title: "Konflik" } });
    const prepared = await changes.prepareChanges(USER, [{ op: "update_note", uid: note.uid!, markdown: "agent", mode: "replace" }]);
    await prisma!.note.update({ where: { id: note.id }, data: { content: "<p>diubah user</p>" } });
    await expect(changes.applyChanges(USER, prepared.prepared)).resolves.toMatchObject({ ok: false, error: expect.stringMatching(/Conflict/) });
    expect((await prisma!.note.findUniqueOrThrow({ where: { id: note.id } })).content).toBe("<p>diubah user</p>");
  });
});
