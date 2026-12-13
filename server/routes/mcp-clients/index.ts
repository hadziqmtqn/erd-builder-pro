import { Router } from "express";
import { authenticate } from "../../lib/middleware.js";
import { logger } from "../../lib/logger.js";
import { getInstallMode } from "../../lib/config.js";
import { prisma } from "../../lib/prisma.js";
import { desktopOnly } from "../connections/middleware.js";
import { getLocalMcpOAuthProvider } from "../../mcp/local-oauth.js";
import {
  MCP_CLIENT_IDS,
  McpConnectError,
  connectClient,
  createConnectEnv,
  disconnectClient,
  ensureLauncherShim,
  getClientStates,
  getRuntimeMcpLaunch,
  mcpServerName,
  testLaunch,
  type McpClientId,
} from "../../mcp/client-connect.js";
import {
  decideProposal,
  getProposal,
  listPendingProposals,
  listClientGrants,
  listRecentProposals,
  publicProposal,
  revokeClientGrants,
  type ProposalDecision,
} from "../../mcp/proposals.js";

const router = Router();
router.use(authenticate);
router.use(["/clients", "/test"], desktopOnly);

/**
 * Approvals exist where an agent can write: Desktop/CLI, and a Web App whose Public MCP uses local OAuth (ERD-009).
 * The routes take the user's app session only; an MCP access token is not a session and cannot reach them.
 */
router.use(["/proposals", "/recent-changes", "/grants"], (_req, res, next) => {
  if (["desktop", "cli"].includes(getInstallMode()) || getLocalMcpOAuthProvider()) return next();
  res.status(404).json({ error: "Not available" });
});

/** Adds the Team name to Web proposals so the dialog says where the change goes. */
async function withWorkspaceNames<T extends { team_id?: string | null }>(proposals: T[]) {
  const ids = [...new Set(proposals.map(proposal => proposal.team_id).filter((id): id is string => Boolean(id)))];
  if (!ids.length || !prisma) return proposals.map(proposal => ({ ...proposal, workspace_name: null }));
  const teams: Array<{ id: string; name: string }> = await (prisma as any).team.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  const names = new Map(teams.map(team => [team.id, team.name]));
  return proposals.map(proposal => ({ ...proposal, workspace_name: proposal.team_id ? names.get(proposal.team_id) ?? null : null }));
}

async function stableLaunch() {
  const launch = getRuntimeMcpLaunch();
  if (!launch) throw new McpConnectError("The MCP launcher is not available in this development build.");
  return ensureLauncherShim(launch, createConnectEnv());
}

function sendError(res: import("express").Response, error: unknown, action: string) {
  if (error instanceof McpConnectError) {
    res.status(422).json({ error: error.message });
    return;
  }
  logger.error({ err: error, action }, "MCP client setup failed");
  res.status(500).json({ error: "The MCP client could not be updated." });
}

const clientId = (value: string): McpClientId | null =>
  (MCP_CLIENT_IDS as string[]).includes(value) ? (value as McpClientId) : null;

router.get("/clients", async (_req, res) => {
  try {
    const launch = await stableLaunch();
    res.json({ server_name: mcpServerName(), launch, clients: await getClientStates(launch, createConnectEnv()) });
  } catch (error) {
    sendError(res, error, "status");
  }
});

router.post("/clients/:id/connect", async (req, res) => {
  const id = clientId(req.params.id);
  if (!id) return res.status(404).json({ error: "Not available" });
  try {
    const launch = await stableLaunch();
    const ctx = createConnectEnv();
    await connectClient(id, launch, ctx);
    logger.info({ client: id }, "MCP client connected");
    res.json({ clients: await getClientStates(launch, ctx) });
  } catch (error) {
    sendError(res, error, "connect");
  }
});

router.post("/clients/:id/disconnect", async (req, res) => {
  const id = clientId(req.params.id);
  if (!id) return res.status(404).json({ error: "Not available" });
  try {
    const launch = await stableLaunch();
    const ctx = createConnectEnv();
    await disconnectClient(id, ctx);
    logger.info({ client: id }, "MCP client disconnected");
    res.json({ clients: await getClientStates(launch, ctx) });
  } catch (error) {
    sendError(res, error, "disconnect");
  }
});

router.post("/test", async (_req, res) => {
  try {
    res.json(await testLaunch(await stableLaunch()));
  } catch (error) {
    sendError(res, error, "test");
  }
});

const userIdOf = (req: import("express").Request) => String((req as any).user?.id ?? "");
const DECISIONS: ProposalDecision[] = ["allow_once", "always_allow", "reject"];

// ERD-009: the user's decision on an MCP write proposal. Only this authenticated route can approve.
router.get("/proposals", async (req, res) => {
  try {
    res.json({ proposals: await withWorkspaceNames(await listPendingProposals(userIdOf(req))) });
  } catch (error) {
    logger.error({ err: error }, "MCP proposals could not be listed");
    res.status(500).json({ error: "Requests from AI agents could not be loaded." });
  }
});

router.get("/proposals/:id", async (req, res) => {
  const proposal = await getProposal(req.params.id, userIdOf(req)).catch(() => null);
  if (!proposal) return res.status(404).json({ error: "Not found" });
  res.json({ proposal: (await withWorkspaceNames([publicProposal(proposal)]))[0] });
});

router.post("/proposals/:id/decision", async (req, res) => {
  const decision = req.body?.decision as ProposalDecision;
  if (!DECISIONS.includes(decision)) return res.status(422).json({ error: "Unknown decision" });
  try {
    const result = await decideProposal(req.params.id, userIdOf(req), decision);
    if (!result) return res.status(404).json({ error: "Not found" });
    if ("onceOnly" in result) return res.status(422).json({ error: "This request can only be allowed once." });
    if (result.conflict) return res.status(409).json({ error: `This request is already ${result.status}.`, status: result.status });
    logger.info({ proposal: req.params.id, decision }, "MCP proposal decided");
    res.json({ status: result.status });
  } catch (error) {
    logger.error({ err: error }, "MCP proposal decision failed");
    res.status(500).json({ error: "The decision could not be saved." });
  }
});

router.get("/recent-changes", async (req, res) => {
  const page = Number.parseInt(String(req.query.page ?? "1"), 10);
  const { proposals, hasMore } = await listRecentProposals(userIdOf(req), Number.isFinite(page) && page > 0 ? page : 1);
  res.json({ proposals, has_more: hasMore });
});

router.get("/grants", async (req, res) => {
  res.json({ grants: await listClientGrants(userIdOf(req)) });
});

// Revokes every "Always allow", or one agent's grants when client_name is given (optionally one category).
router.delete("/grants", async (req, res) => {
  const clientName = typeof req.query.client_name === "string" ? req.query.client_name : undefined;
  const category = req.query.category === "projects" || req.query.category === "files" ? req.query.category : undefined;
  await revokeClientGrants(userIdOf(req), clientName ? { clientName, category } : undefined);
  logger.info({ client: clientName ?? "all", category: category ?? "all" }, "MCP Always allow revoked");
  res.json({ grants: await listClientGrants(userIdOf(req)) });
});

export default router;
