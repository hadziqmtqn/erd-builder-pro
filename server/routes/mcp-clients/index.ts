import { Router } from "express";
import { authenticate } from "../../lib/middleware.js";
import { logger } from "../../lib/logger.js";
import { desktopOnly } from "../connections/middleware.js";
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

const router = Router();
router.use(authenticate, desktopOnly);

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

export default router;
