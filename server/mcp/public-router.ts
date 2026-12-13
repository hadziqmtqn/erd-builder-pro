import express, { type Router } from "express";
import rateLimit from "express-rate-limit";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { mcpAuthRouter } from "@modelcontextprotocol/sdk/server/auth/router.js";
import {
  getOAuthProtectedResourceMetadataUrl,
  hostHeaderValidation,
  originValidation,
  requireBearerAuth,
} from "@modelcontextprotocol/express";
import { getInstallMode } from "../lib/config.js";
import { logger } from "../lib/logger.js";
import { createSupabaseMcpTokenVerifier, getPublicMcpConfig } from "./public-auth.js";
import { activateLocalMcpOAuth, hashOAuthSecret } from "./local-oauth.js";
import { registerPublicMcpTools } from "./public-tools.js";
import { listPublicWorkspaces, MCP_READ_SCOPE, MCP_WRITE_SCOPE, publicWriteContext } from "./public-write.js";
import { registerWriteTools } from "./write-tools.js";
import * as z from "zod/v4";

export function createPublicMcpRouter(): Router | null {
  if (["desktop", "cli"].includes(getInstallMode())) {
    if (process.env.MCP_PUBLIC_URL) {
      logger.warn("Ignoring MCP_PUBLIC_URL because this is a local-authenticated deployment");
    }
    return null;
  }
  const config = getPublicMcpConfig();
  if (!config) return null;

  const router = express.Router();
  const endpointPath = config.resourceUrl.pathname || "/";
  const metadataUrl = getOAuthProtectedResourceMetadataUrl(config.resourceUrl);
  const metadataPath = new URL(metadataUrl).pathname;
  const allowedOrigins = new Set([config.resourceUrl.hostname]);
  for (const value of (process.env.CORS_ORIGINS || "").split(",")) {
    try { if (value.trim()) allowedOrigins.add(new URL(value.trim()).hostname); } catch { /* ignored */ }
  }
  const secureHost = hostHeaderValidation([config.resourceUrl.hostname]);
  const secureOrigin = originValidation([...allowedOrigins]);
  const limiter = rateLimit({
    windowMs: 60_000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "MCP request limit exceeded" },
  });
  const localProvider = config.authProvider === "local" ? activateLocalMcpOAuth(config) : null;
  const verifier = localProvider || createSupabaseMcpTokenVerifier(config);
  const handler = createMcpHandler(({ authInfo }) => {
    const userId = authInfo?.extra?.userId;
    if (typeof userId !== "string" || !userId) throw new Error("Authenticated MCP user is missing");
    const canWrite = config.authProvider === "local" && Boolean(authInfo?.scopes.includes(MCP_WRITE_SCOPE));
    const server = new McpServer({ name: "erdbpro-web", version: process.env.APP_VERSION || "3.3.4" }, {
      maxToolInputElements: 1000,
      instructions: canWrite
        ? "Read ERD Builder Pro Web App workspace content and propose creating or editing Projects, Notes, Flowcharts, and ERDs. Every write is a proposal the user approves in the ERD Builder Pro app; you cannot approve it. Call workspace_get_rules before proposing (the user's direct instruction wins over their AI Rules, which win over the conventions), pick the workspace with workspace_list_workspaces, show the user the preview, then call workspace_apply_proposal. There is no delete. DB Client, production database diagrams, credentials, SQL execution, and filesystem access are unavailable."
        : "Read ERD Builder Pro Web App workspace content only. DB Client, production database diagrams, credentials, SQL execution, filesystem access, and all write operations are unavailable.",
    });
    registerPublicMcpTools(server, userId);
    if (canWrite) {
      const clientId = authInfo!.clientId;
      const label = async () => (await localProvider?.clientsStore.getClient(clientId))?.client_name || null;
      server.registerTool("workspace_list_workspaces", {
        description: "List the workspaces you may propose changes to: Personal, and each active Team with the user's role. Pass the workspace value to workspace_propose_changes.",
        inputSchema: z.object({}),
        annotations: { readOnlyHint: true, openWorldHint: false },
      }, async () => {
        const value = await listPublicWorkspaces(userId);
        return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }], structuredContent: value };
      });
      registerWriteTools(server as any, publicWriteContext(userId, clientId, label, new URL("/", config.resourceUrl)));
    }
    return server;
  }, { legacy: "stateless", responseMode: "json", onerror: error => logger.warn({ err: error }, "Public MCP request failed") });
  const nodeHandler = toNodeHandler(handler, { onerror: error => logger.error({ err: error }, "Public MCP transport failed") });

  if (config.authProvider === "local") {
    router.use([
      "/authorize",
      "/token",
      "/register",
      "/revoke",
      "/.well-known/oauth-authorization-server",
      metadataPath,
    ], secureHost);
    router.use(["/token", "/revoke"], express.urlencoded({ extended: false }), (req, _res, next) => {
      if (typeof req.body?.client_secret === "string") req.body.client_secret = hashOAuthSecret(req.body.client_secret);
      next();
    });
    router.use(mcpAuthRouter({
      provider: localProvider!,
      issuerUrl: config.issuerUrl,
      baseUrl: new URL("/", config.resourceUrl),
      resourceServerUrl: config.resourceUrl,
      scopesSupported: config.scopes,
      resourceName: "ERD Builder Pro Web App",
    }) as express.RequestHandler);
  } else {
    router.get(metadataPath, secureHost, (_req, res) => {
      res.set("Cache-Control", "public, max-age=300");
      res.json({
        resource: config.resourceUrl.href,
        authorization_servers: [config.issuerUrl.href],
        scopes_supported: config.scopes,
        resource_name: "ERD Builder Pro Web App",
      });
    });
  }

  router.post(
    endpointPath,
    secureHost,
    secureOrigin,
    limiter,
    express.json({ limit: "1mb", type: ["application/json", "application/*+json"] }),
    // Every token needs read access; write tools are added per request only for tokens that also carry mcp:write.
    requireBearerAuth({ verifier, requiredScopes: config.authProvider === "local" ? [MCP_READ_SCOPE] : config.scopes, resourceMetadataUrl: metadataUrl, expectedResource: config.resourceUrl }),
    (req, res, next) => { void nodeHandler(req, res, req.body).catch(next); },
  );
  router.all(endpointPath, secureHost, (_req, res) => {
    res.set("Allow", "POST").status(405).json({ error: "Method not allowed" });
  });

  return router;
}
