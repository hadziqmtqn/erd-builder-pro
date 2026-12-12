import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma.js";

// ERD-009: an MCP write waits here until the user decides in the app. The MCP process can create
// proposals and read decisions, but only the app's authenticated route records a decision.

export const PROPOSAL_TTL_MS = 10 * 60 * 1000;
export const SESSION_GRANT_TTL_MS = 12 * 60 * 60 * 1000;

export type ProposalStatus = "pending" | "approved" | "rejected" | "applying" | "applied" | "failed" | "expired";
export type ProposalDecision = "approve" | "approve_session" | "reject";

export type ProposalRecord = {
  id: string;
  user_id: string;
  session_id: string;
  client_name: string | null;
  summary: string;
  payload: string;
  preview: string;
  always_ask: number;
  status: ProposalStatus;
  approved_by: string | null;
  result: string | null;
  created_at: string;
  expires_at: string;
  decided_at: string | null;
};

let tablesReady: Promise<void> | null = null;

function db() {
  if (!prisma) throw new Error("Local database is not available");
  return prisma;
}

export function ensureProposalTables() {
  tablesReady ??= (async () => {
    await db().$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "mcp_proposals" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "user_id" TEXT NOT NULL,
        "session_id" TEXT NOT NULL,
        "client_name" TEXT,
        "summary" TEXT NOT NULL,
        "payload" TEXT NOT NULL,
        "preview" TEXT NOT NULL,
        "always_ask" INTEGER NOT NULL DEFAULT 0,
        "status" TEXT NOT NULL,
        "approved_by" TEXT,
        "result" TEXT,
        "created_at" TEXT NOT NULL,
        "expires_at" TEXT NOT NULL,
        "decided_at" TEXT
      )`);
    await db().$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "idx_mcp_proposals_user_status" ON "mcp_proposals"("user_id", "status")`);
    await db().$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "mcp_session_grants" (
        "session_id" TEXT NOT NULL PRIMARY KEY,
        "user_id" TEXT NOT NULL,
        "client_name" TEXT,
        "created_at" TEXT NOT NULL,
        "expires_at" TEXT NOT NULL
      )`);
  })().catch((error) => {
    tablesReady = null;
    throw error;
  });
  return tablesReady;
}

const nowIso = () => new Date().toISOString();

async function expireStale(userId: string) {
  const now = nowIso();
  await db().$executeRaw`UPDATE "mcp_proposals" SET "status" = 'expired', "decided_at" = ${now}
    WHERE "user_id" = ${userId} AND "status" = 'pending' AND "expires_at" < ${now}`;
}

async function hasSessionGrant(userId: string, sessionId: string) {
  const rows = await db().$queryRaw<{ session_id: string }[]>`SELECT "session_id" FROM "mcp_session_grants"
    WHERE "session_id" = ${sessionId} AND "user_id" = ${userId} AND "expires_at" > ${nowIso()}`;
  return rows.length > 0;
}

export async function createProposal(input: {
  userId: string;
  sessionId: string;
  clientName?: string | null;
  summary: string;
  payload: unknown;
  preview: unknown;
  alwaysAsk: boolean;
}) {
  await ensureProposalTables();
  const id = randomUUID();
  const createdAt = nowIso();
  const expiresAt = new Date(Date.now() + PROPOSAL_TTL_MS).toISOString();
  // A session allowance covers file creates and edits only; a new Project and a history restore are asked every time.
  const granted = !input.alwaysAsk && await hasSessionGrant(input.userId, input.sessionId);
  const status: ProposalStatus = granted ? "approved" : "pending";
  await db().$executeRaw`INSERT INTO "mcp_proposals"
    ("id", "user_id", "session_id", "client_name", "summary", "payload", "preview", "always_ask", "status", "approved_by", "created_at", "expires_at", "decided_at")
    VALUES (${id}, ${input.userId}, ${input.sessionId}, ${input.clientName ?? null}, ${input.summary},
      ${JSON.stringify(input.payload)}, ${JSON.stringify(input.preview)}, ${input.alwaysAsk ? 1 : 0}, ${status},
      ${granted ? "session" : null}, ${createdAt}, ${expiresAt}, ${granted ? createdAt : null})`;
  return { id, status, expiresAt };
}

export async function getProposal(id: string, userId: string): Promise<ProposalRecord | null> {
  await ensureProposalTables();
  await expireStale(userId);
  const rows = await db().$queryRaw<ProposalRecord[]>`SELECT * FROM "mcp_proposals" WHERE "id" = ${id} AND "user_id" = ${userId}`;
  return rows[0] ?? null;
}

export async function listPendingProposals(userId: string) {
  await ensureProposalTables();
  await expireStale(userId);
  const rows = await db().$queryRaw<ProposalRecord[]>`SELECT * FROM "mcp_proposals"
    WHERE "user_id" = ${userId} AND "status" = 'pending' ORDER BY "created_at" ASC`;
  return rows.map(publicProposal);
}

export function publicProposal(row: ProposalRecord) {
  return {
    id: row.id,
    client_name: row.client_name,
    summary: row.summary,
    preview: JSON.parse(row.preview),
    always_ask: Number(row.always_ask) === 1,
    status: row.status,
    approved_by: row.approved_by,
    result: row.result ? JSON.parse(row.result) : null,
    created_at: row.created_at,
    expires_at: row.expires_at,
  };
}

/** Called only from the app's authenticated route: the user's click is the approval. */
export async function decideProposal(id: string, userId: string, decision: ProposalDecision) {
  const proposal = await getProposal(id, userId);
  if (!proposal) return null;
  if (proposal.status !== "pending") return { conflict: true as const, status: proposal.status };
  const now = nowIso();
  const status: ProposalStatus = decision === "reject" ? "rejected" : "approved";
  const approvedBy = decision === "reject" ? null : "user";
  const updated = await db().$executeRaw`UPDATE "mcp_proposals" SET "status" = ${status}, "approved_by" = ${approvedBy}, "decided_at" = ${now}
    WHERE "id" = ${id} AND "user_id" = ${userId} AND "status" = 'pending'`;
  if (updated !== 1) return { conflict: true as const, status: (await getProposal(id, userId))?.status ?? "expired" };
  if (decision === "approve_session") {
    const expiresAt = new Date(Date.now() + SESSION_GRANT_TTL_MS).toISOString();
    await db().$executeRaw`DELETE FROM "mcp_session_grants" WHERE "session_id" = ${proposal.session_id}`;
    await db().$executeRaw`INSERT INTO "mcp_session_grants" ("session_id", "user_id", "client_name", "created_at", "expires_at")
      VALUES (${proposal.session_id}, ${userId}, ${proposal.client_name}, ${now}, ${expiresAt})`;
  }
  return { conflict: false as const, status };
}

export async function listSessionGrants(userId: string) {
  await ensureProposalTables();
  return db().$queryRaw<{ session_id: string; client_name: string | null; created_at: string; expires_at: string }[]>`
    SELECT "session_id", "client_name", "created_at", "expires_at" FROM "mcp_session_grants"
    WHERE "user_id" = ${userId} AND "expires_at" > ${nowIso()} ORDER BY "created_at" DESC`;
}

export async function revokeSessionGrants(userId: string) {
  await ensureProposalTables();
  return db().$executeRaw`DELETE FROM "mcp_session_grants" WHERE "user_id" = ${userId}`;
}

/** Moves an approved proposal to applying exactly once, so two apply calls cannot both write. */
export async function claimApprovedProposal(id: string, userId: string) {
  const claimed = await db().$executeRaw`UPDATE "mcp_proposals" SET "status" = 'applying'
    WHERE "id" = ${id} AND "user_id" = ${userId} AND "status" = 'approved'`;
  return claimed === 1;
}

export async function finishProposal(id: string, status: "applied" | "failed", result: unknown) {
  await db().$executeRaw`UPDATE "mcp_proposals" SET "status" = ${status}, "result" = ${JSON.stringify(result)} WHERE "id" = ${id}`;
}

export async function waitForDecision(id: string, userId: string, timeoutMs: number, pollMs = 500) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const proposal = await getProposal(id, userId);
    if (!proposal || proposal.status !== "pending" || Date.now() >= deadline) return proposal;
    await new Promise(resolve => setTimeout(resolve, pollMs));
  }
}
