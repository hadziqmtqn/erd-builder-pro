import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma.js";
import { addColumnIfMissing } from "../lib/startup-schema-migration.js";

// ERD-009: an MCP write waits here until the user decides in the app. The MCP process can create
// proposals and read decisions, but only the app's authenticated route records a decision.

export const PROPOSAL_TTL_MS = 10 * 60 * 1000;
/** Changes one agent may apply in an hour under "Always allow" before requests ask again. */
export const ALWAYS_ALLOW_HOURLY_LIMIT = 100;

export type ProposalStatus = "pending" | "approved" | "rejected" | "applying" | "applied" | "failed" | "expired";
export type ProposalDecision = "allow_once" | "always_allow" | "reject";
export type GrantCategory = "projects" | "files";
export type ProposalScope = { categories: GrantCategory[]; onceOnly: string[]; changeCount: number };

export type ProposalRecord = {
  id: string;
  user_id: string;
  session_id: string;
  /** Who "Always allow" is keyed to: the MCP client name on Desktop/CLI, the OAuth client_id on the Web App. */
  client_name: string | null;
  /** The agent's display name when client_name is an OAuth client_id. */
  client_label: string | null;
  /** The Team workspace the proposal writes to; null for the Personal workspace or a Desktop/CLI install. */
  team_id: string | null;
  summary: string;
  payload: string;
  preview: string;
  scope: string;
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

// The Prisma schemas own both tables (BUG-130): db push in Docker and schema.sql on Desktop/CLI create them. This
// idempotent copy only covers a database that skipped the push (npm run dev, legacy Supabase); keep it identical to
// the McpProposal and McpClientGrant models.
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
        "scope" TEXT NOT NULL DEFAULT '{}',
        "status" TEXT NOT NULL,
        "approved_by" TEXT,
        "result" TEXT,
        "created_at" TEXT NOT NULL,
        "expires_at" TEXT NOT NULL,
        "decided_at" TEXT
      )`);
    // Development databases made before "Always allow" (ERD-009) lack this column.
    await addColumnIfMissing("mcp_proposals", "scope", `"scope" TEXT NOT NULL DEFAULT '{}'`);
    // Public MCP on the Web App (ERD-009) binds a proposal to a workspace and names the OAuth client.
    await addColumnIfMissing("mcp_proposals", "team_id", `"team_id" TEXT`);
    await addColumnIfMissing("mcp_proposals", "client_label", `"client_label" TEXT`);
    await db().$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "idx_mcp_proposals_user_status" ON "mcp_proposals"("user_id", "status")`);
    await db().$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "mcp_client_grants" (
        "user_id" TEXT NOT NULL,
        "client_name" TEXT NOT NULL,
        "category" TEXT NOT NULL,
        "created_at" TEXT NOT NULL,
        PRIMARY KEY ("user_id", "client_name", "category")
      )`);
    await addColumnIfMissing("mcp_client_grants", "client_label", `"client_label" TEXT`);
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

async function grantedCategories(userId: string, clientName: string) {
  const rows = await db().$queryRaw<{ category: GrantCategory }[]>`SELECT "category" FROM "mcp_client_grants"
    WHERE "user_id" = ${userId} AND "client_name" = ${clientName}`;
  return new Set(rows.map(row => row.category));
}

async function changesAppliedLastHour(userId: string, clientName: string) {
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const rows = await db().$queryRaw<{ scope: string }[]>`SELECT "scope" FROM "mcp_proposals"
    WHERE "user_id" = ${userId} AND "client_name" = ${clientName} AND "approved_by" = 'always' AND "created_at" > ${since}`;
  return rows.reduce((sum, row) => sum + (Number(JSON.parse(row.scope).changeCount) || 0), 0);
}

/** "Always allow" covers a request only when it removes nothing, every category is granted, and the hourly cap holds. */
export async function coveredByAlwaysAllow(userId: string, clientName: string | null | undefined, scope: ProposalScope) {
  if (!clientName || scope.onceOnly.length > 0 || scope.categories.length === 0) return false;
  const granted = await grantedCategories(userId, clientName);
  if (!scope.categories.every(category => granted.has(category))) return false;
  return (await changesAppliedLastHour(userId, clientName)) + scope.changeCount <= ALWAYS_ALLOW_HOURLY_LIMIT;
}

export async function createProposal(input: {
  userId: string;
  sessionId: string;
  clientName?: string | null;
  clientLabel?: string | null;
  teamId?: string | null;
  summary: string;
  payload: unknown;
  preview: unknown;
  scope: ProposalScope;
}) {
  await ensureProposalTables();
  const id = randomUUID();
  const createdAt = nowIso();
  const expiresAt = new Date(Date.now() + PROPOSAL_TTL_MS).toISOString();
  const granted = await coveredByAlwaysAllow(input.userId, input.clientName, input.scope);
  const status: ProposalStatus = granted ? "approved" : "pending";
  await db().$executeRaw`INSERT INTO "mcp_proposals"
    ("id", "user_id", "session_id", "client_name", "client_label", "team_id", "summary", "payload", "preview", "scope", "status", "approved_by", "created_at", "expires_at", "decided_at")
    VALUES (${id}, ${input.userId}, ${input.sessionId}, ${input.clientName ?? null}, ${input.clientLabel ?? null}, ${input.teamId ?? null}, ${input.summary},
      ${JSON.stringify(input.payload)}, ${JSON.stringify(input.preview)}, ${JSON.stringify(input.scope)}, ${status},
      ${granted ? "always" : null}, ${createdAt}, ${expiresAt}, ${granted ? createdAt : null})`;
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
    client_name: row.client_label || row.client_name,
    team_id: row.team_id ?? null,
    summary: row.summary,
    preview: JSON.parse(row.preview),
    // The app's API sends snake_case keys, so the scope is shaped that way here as well.
    scope: (({ categories = [], onceOnly = [], changeCount = 0 }: Partial<ProposalScope>) => ({
      categories, once_only: onceOnly, change_count: changeCount,
    }))(JSON.parse(row.scope)),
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
  if (decision === "always_allow") {
    // Checked before the decision is stored, so a request that may only be allowed once is never approved as "always".
    const scope = JSON.parse(proposal.scope) as ProposalScope;
    if (scope.onceOnly.length || !proposal.client_name) return { conflict: true as const, status: "pending" as ProposalStatus, onceOnly: true as const };
  }
  const updated = await db().$executeRaw`UPDATE "mcp_proposals" SET "status" = ${status}, "approved_by" = ${approvedBy}, "decided_at" = ${now}
    WHERE "id" = ${id} AND "user_id" = ${userId} AND "status" = 'pending'`;
  if (updated !== 1) return { conflict: true as const, status: (await getProposal(id, userId))?.status ?? "expired" };
  if (decision === "always_allow") {
    const scope = JSON.parse(proposal.scope) as ProposalScope;
    for (const category of scope.categories) {
      await db().$executeRaw`DELETE FROM "mcp_client_grants" WHERE "user_id" = ${userId} AND "client_name" = ${proposal.client_name} AND "category" = ${category}`;
      await db().$executeRaw`INSERT INTO "mcp_client_grants" ("user_id", "client_name", "client_label", "category", "created_at")
        VALUES (${userId}, ${proposal.client_name}, ${proposal.client_label ?? null}, ${category}, ${now})`;
    }
  }
  return { conflict: false as const, status };
}

export async function listClientGrants(userId: string) {
  await ensureProposalTables();
  return db().$queryRaw<{ client_name: string; client_label: string | null; category: GrantCategory; created_at: string }[]>`
    SELECT "client_name", "client_label", "category", "created_at" FROM "mcp_client_grants"
    WHERE "user_id" = ${userId} ORDER BY "client_name", "category"`;
}

export async function revokeClientGrants(userId: string, filter?: { clientName: string; category?: GrantCategory }) {
  await ensureProposalTables();
  if (!filter) return db().$executeRaw`DELETE FROM "mcp_client_grants" WHERE "user_id" = ${userId}`;
  if (filter.category) {
    return db().$executeRaw`DELETE FROM "mcp_client_grants" WHERE "user_id" = ${userId} AND "client_name" = ${filter.clientName} AND "category" = ${filter.category}`;
  }
  return db().$executeRaw`DELETE FROM "mcp_client_grants" WHERE "user_id" = ${userId} AND "client_name" = ${filter.clientName}`;
}

export const RECENT_PAGE_SIZE = 10;

/** One page of finished requests, newest first; one extra row tells whether a next page exists. */
export async function listRecentProposals(userId: string, page = 1) {
  await ensureProposalTables();
  await expireStale(userId);
  const offset = (Math.max(1, Math.floor(page)) - 1) * RECENT_PAGE_SIZE;
  const rows = await db().$queryRaw<ProposalRecord[]>`SELECT * FROM "mcp_proposals"
    WHERE "user_id" = ${userId} AND "status" IN ('applied', 'failed', 'rejected')
    ORDER BY "created_at" DESC, "id" DESC LIMIT ${RECENT_PAGE_SIZE + 1} OFFSET ${offset}`;
  return { proposals: rows.slice(0, RECENT_PAGE_SIZE).map(publicProposal), hasMore: rows.length > RECENT_PAGE_SIZE };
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
