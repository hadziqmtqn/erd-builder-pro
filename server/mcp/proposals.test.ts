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

async function propose(clientName: string, input: Parameters<typeof changes.prepareChanges>[1], userId = USER) {
  const prepared = await changes.prepareChanges(userId, input);
  return {
    prepared,
    proposal: await proposals.createProposal({
      userId, sessionId: "session", clientName, summary: "test",
      payload: prepared.prepared, preview: prepared.preview, scope: prepared.scope,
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
    expect(prepared.scope).toEqual({ categories: ["projects"], onceOnly: [], changeCount: 4 });
    const warnings = prepared.preview.flatMap(item => item.warnings);
    expect(warnings).toEqual(expect.arrayContaining([
      'Table "order" should use a plural name.',
      "Primary key order.id should be bigint.",
      'Decision "Lunas?" should have at least two outgoing paths.',
    ]));
    expect(await prisma!.project.count({ where: { userId: USER } })).toBe(0);
    expect(await proposals.claimApprovedProposal(proposal.id, USER)).toBe(false);

    await expect(proposals.decideProposal(proposal.id, OTHER, "allow_once")).resolves.toBeNull();
    await expect(proposals.decideProposal(proposal.id, USER, "allow_once")).resolves.toMatchObject({ conflict: false, status: "approved" });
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
    await expect(proposals.decideProposal(proposal.id, USER, "allow_once")).resolves.toMatchObject({ conflict: true, status: "rejected" });
    expect(await proposals.claimApprovedProposal(proposal.id, USER)).toBe(false);
    expect(await prisma!.note.count({ where: { title: "Ditolak" } })).toBe(0);
  });

  it("expires an undecided proposal", async () => {
    const { proposal } = await propose("session-c", [{ op: "create_note", title: "Lama", markdown: "x" }]);
    await prisma!.$executeRaw`UPDATE "mcp_proposals" SET "expires_at" = ${new Date(Date.now() - 1000).toISOString()} WHERE "id" = ${proposal.id}`;
    expect((await proposals.getProposal(proposal.id, USER))?.status).toBe("expired");
    await expect(proposals.decideProposal(proposal.id, USER, "allow_once")).resolves.toMatchObject({ conflict: true, status: "expired" });
  });

  it("applies Always allow per agent and category, but never to removals", async () => {
    const first = await propose("agent-a", [{ op: "create_note", title: "Selalu 1", markdown: "satu" }]);
    expect(first.proposal.status).toBe("pending");
    await expect(proposals.decideProposal(first.proposal.id, USER, "always_allow")).resolves.toMatchObject({ status: "approved" });
    await apply(first.proposal.id);
    expect(await proposals.listClientGrants(USER)).toEqual([expect.objectContaining({ client_name: "agent-a", category: "files" })]);

    const note = await prisma!.note.findFirstOrThrow({ where: { title: "Selalu 1" } });
    const append = await propose("agent-a", [{ op: "update_note", uid: note.uid!, markdown: "dua", mode: "append" }]);
    expect(append.proposal.status).toBe("approved");
    expect((await proposals.getProposal(append.proposal.id, USER))?.approved_by).toBe("always");
    await apply(append.proposal.id);
    expect((await prisma!.note.findUniqueOrThrow({ where: { id: note.id } })).content).toMatch(/satu.*dua/s);

    // Replacing the whole Note removes content: only Allow once, even with Always allow.
    const replace = await propose("agent-a", [{ op: "update_note", uid: note.uid!, markdown: "baru", mode: "replace" }]);
    expect(replace.proposal.status).toBe("pending");
    expect(replace.prepared.scope.onceOnly).toHaveLength(1);
    await expect(proposals.decideProposal(replace.proposal.id, USER, "always_allow")).resolves.toMatchObject({ onceOnly: true });

    // Files do not cover Projects, and another agent has no grant.
    expect((await propose("agent-a", [{ op: "create_project", name: "Butuh izin" }])).proposal.status).toBe("pending");
    expect((await propose("agent-b", [{ op: "create_note", title: "Agent lain", markdown: "x" }])).proposal.status).toBe("pending");

    const project = await propose("agent-a", [{ op: "create_project", name: "Proyek A" }, { op: "create_note", title: "Di proyek", markdown: "x", project_name: "Proyek A" }]);
    await proposals.decideProposal(project.proposal.id, USER, "always_allow");
    await apply(project.proposal.id);
    expect((await propose("agent-a", [{ op: "create_project", name: "Proyek B" }])).proposal.status).toBe("approved");

    await proposals.revokeClientGrants(USER, { clientName: "agent-a", category: "projects" });
    expect((await propose("agent-a", [{ op: "create_project", name: "Proyek C" }])).proposal.status).toBe("pending");
    await proposals.revokeClientGrants(USER);
    expect((await propose("agent-a", [{ op: "create_note", title: "Setelah cabut", markdown: "x" }])).proposal.status).toBe("pending");
  });

  it("asks again once an agent passes the hourly limit", async () => {
    const first = await propose("agent-limit", [{ op: "create_note", title: "Limit 0", markdown: "x" }]);
    await proposals.decideProposal(first.proposal.id, USER, "always_allow");
    const many = Array.from({ length: 20 }, (_, index) => ({ op: "create_note" as const, title: `Limit ${index + 1}`, markdown: "x" }));
    for (let round = 0; round < 5; round++) {
      expect((await propose("agent-limit", many)).proposal.status).toBe("approved");
    }
    expect((await propose("agent-limit", [{ op: "create_note", title: "Limit lewat", markdown: "x" }])).proposal.status).toBe("pending");
  });

  it("pages finished requests newest first", async () => {
    const pager = "paging-user";
    await prisma!.user.create({ data: { id: pager, email: "paging@test.local", password: "test" } });
    for (let index = 0; index < proposals.RECENT_PAGE_SIZE + 2; index++) {
      const { proposal } = await propose("agent-pages", [{ op: "create_note", title: `Page ${index}`, markdown: "x" }], pager);
      await proposals.decideProposal(proposal.id, pager, "reject");
    }
    const first = await proposals.listRecentProposals(pager, 1);
    const second = await proposals.listRecentProposals(pager, 2);
    expect(first.proposals).toHaveLength(proposals.RECENT_PAGE_SIZE);
    expect(first.hasMore).toBe(true);
    expect(second.proposals).toHaveLength(2);
    expect(second.hasMore).toBe(false);
    const ids = [...first.proposals, ...second.proposals].map(item => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("reports removed ERD tables and columns and keeps the layout of kept tables", async () => {
    const created = await changes.applyChanges(USER, (await changes.prepareChanges(USER, [{
      op: "create_erd", name: "Hapus kolom",
      dbml: "Table users {\n  id bigint [pk]\n  email varchar\n}\nTable logs {\n  id bigint [pk]\n}",
    }])).prepared);
    const uid = created.applied[0].uid;
    const diagram = await prisma!.diagram.findFirstOrThrow({ where: { uid } });
    await prisma!.entity.updateMany({ where: { diagramId: diagram.id, name: "users" }, data: { x: 777, y: 333 } });
    const prepared = await changes.prepareChanges(USER, [{ op: "update_erd", uid, dbml: "Table users {\n  id bigint [pk]\n  name varchar\n}" }]);
    expect(prepared.scope.onceOnly).toHaveLength(1);
    expect(prepared.scope.onceOnly[0]).toMatch(/^Removes from ERD "Hapus kolom": /);
    expect(prepared.scope.onceOnly[0]).toContain("table logs");
    expect(prepared.scope.onceOnly[0]).toContain("column users.email");
    expect(prepared.prepared[0].entities[0]).toMatchObject({ name: "users", x: 777, y: 333 });
  });

  it("reports removed Flowchart symbols and connections", async () => {
    const flowchart = { nodes: [{ id: 1, label: "Mulai", shape: "oval" as const }, { id: 2, label: "Cek", shape: "rectangle" as const }, { id: 3, label: "Selesai", shape: "oval" as const }], edges: [{ source: 1, target: 2 }, { source: 2, target: 3 }] };
    const created = await changes.applyChanges(USER, (await changes.prepareChanges(USER, [{ op: "create_flowchart", title: "Alur hapus", flowchart }])).prepared);
    const uid = created.applied[0].uid;
    const additive = await changes.prepareChanges(USER, [{ op: "update_flowchart", uid, flowchart: { nodes: [...flowchart.nodes, { id: 4, label: "Arsip" }], edges: [...flowchart.edges, { source: 3, target: 4 }] } }]);
    expect(additive.scope.onceOnly).toEqual([]);
    const removing = await changes.prepareChanges(USER, [{ op: "update_flowchart", uid, flowchart: { nodes: [flowchart.nodes[0], flowchart.nodes[2]], edges: [{ source: 1, target: 3 }] } }]);
    expect(removing.scope.onceOnly).toEqual(['Removes from Flowchart "Alur hapus": symbol "Cek".']);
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
