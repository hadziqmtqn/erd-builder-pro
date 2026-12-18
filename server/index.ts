// BigInt serialization fix for Prisma — JSON.stringify cannot handle BigInt by default.
// Keep them as strings so IDs are never rounded beyond JS safe integer range.
(BigInt.prototype as any).toJSON = function () { return this.toString(); };

import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import path from "node:path";

import { authenticate, checkSupabase } from "./lib/middleware.js";
import { accountMatchGuard } from "./lib/account-match.js";
import { httpLogger, logger, requestIdMiddleware, redactLogValue } from "./lib/logger.js";
import { getInstallMode, isDesktopInstall } from "./lib/config.js";
import { isSameHostOrigin } from "./lib/same-origin.js";
import authRouter from "./routes/auth/index.js";
import diagramsRouter from "./routes/diagrams/index.js";
import projectsRouter from "./routes/projects/index.js";
import searchRouter from "./routes/search/index.js";
import notesRouter from "./routes/notes/index.js";
import drawingsRouter from "./routes/drawings/index.js";
import flowchartsRouter from "./routes/flowcharts/index.js";
import feedbackRouter from "./routes/feedback/index.js";
import backupsRouter from "./routes/backups/index.js";
import { initAutoBackupScheduler } from "./lib/auto-backup-init.js";
import commonRouter from "./routes/common/index.js";
import storageUsageRouter from "./routes/storage-usage/index.js";
import trialSurveyRouter from "./routes/trial-survey/index.js";
import notificationsRouter from "./routes/notifications/index.js";
import aiRouter from "./routes/ai/index.js";
import aiSettingsRouter from "./routes/ai-settings/index.js";
import aiChatRouter from "./routes/ai-chat/index.js";
import guestImportRouter from "./routes/guest-import/index.js";
import desktopImportRouter from "./routes/desktop-import/index.js";
import connectionsRouter from "./routes/connections/index.js";
import storageRouter from "./routes/storage/index.js";
import entityChangesRouter from "./routes/entity-changes/index.js";
import dbClientsRouter from "./routes/db-clients/index.js";
import repositoriesRouter from "./routes/repositories/index.js";
import oauthConsentRouter from "./routes/oauth-consent.js";
import teamsRouter from "./routes/teams/index.js";
import usersRouter from "./routes/users/index.js";
import { createPublicMcpRouter } from "./mcp/public-router.js";
import { getPublicMcpClientConfig } from "./mcp/public-auth.js";
import { McpConnectError, createConnectEnv, ensureLauncherShim, getRuntimeMcpLaunch, mcpServerName } from "./mcp/client-connect.js";
import mcpClientsRouter from "./routes/mcp-clients/index.js";
import controlPlaneRouter from "./routes/control-plane.js";
import { createAuthRateLimiters } from "./lib/auth-rate-limit.js";

const app = express();
app.use(requestIdMiddleware);

// Trust proxy for Vercel (X-Forwarded-For) — required by express-rate-limit
app.set('trust proxy', 1);

// Security headers
const isProd = process.env.NODE_ENV === 'production';
const securityHeaders = (upgradeInsecureRequests: boolean) => helmet({
  contentSecurityPolicy: isProd ? {
    directives: {
      defaultSrc: ["'self'"],
      // wasm-unsafe-eval: sql.js WebAssembly. Staging RC.39 showed no eval/Function calls in Notes, docx import/export, Drawing or Mermaid (SEC-001).
      scriptSrc: ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      // Excalidraw loads fonts via esm.sh CDN
      fontSrc: ["'self'", "data:", "https://fonts.gstatic.com", "https://esm.sh"],
      // https: instead of *: upgrade-insecure-requests already forces https, and this drops foreign ws:/wss:.
      // Self-host storage and note image export use admin-configured hosts, so a fixed host list would break them.
      imgSrc: ["'self'", "data:", "blob:", "https:"],
      connectSrc: ["'self'", "https:"],
      frameSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      // On a plain-HTTP install (LAN IP, Dokploy sslip.io) this would rewrite every asset to https and blank the page (BUG-074).
      ...(upgradeInsecureRequests ? {} : { upgradeInsecureRequests: null }),
    },
  } : false,
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: "cross-origin" },
});
const httpsSecurityHeaders = securityHeaders(true);
const httpSecurityHeaders = securityHeaders(false);
app.use((req, res, next) => (req.secure ? httpsSecurityHeaders : httpSecurityHeaders)(req, res, next));

// CORS — configurable via CORS_ORIGINS env var
// In production, Vercel domains (*.vercel.app) are allowed by default
// Set CORS_ORIGINS="https://yourdomain.com,https://www.yourdomain.com" for custom domains
const allowedOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(",").map(s => s.trim())
  : [];

const corsMiddleware = cors({
  origin: (origin, callback) => {
    if (!origin) {
      return callback(null, true);
    }
    
    // Dev mode: allow all origins
    if (process.env.NODE_ENV !== "production") {
      return callback(null, true);
    }
    
    // Desktop mode: backend runs locally on the same machine as the
    // frontend (Tauri webview). The Origin header varies across platforms
    // and Tauri versions — it can be tauri://, https://tauri.localhost,
    // file://, or even null. There is no cross-origin risk when both
    // frontend and backend are on the same local machine. Docker on SQLite
    // is a server, so it gets the same origin checks as PostgreSQL.
    if (isDesktopInstall()) {
      return callback(null, true);
    }
    
    // Tauri desktop: allow custom protocol
    if (origin.startsWith("tauri://")) {
      return callback(null, true);
    }
    
    // Localhost: allow for local testing
    if (
      origin.startsWith("http://localhost:") ||
      origin.startsWith("http://127.0.0.1:")
    ) {
      return callback(null, true);
    }
    
    // Desktop app (Tauri): file:// protocol (Windows installer)
    if (origin.startsWith("file://")) {
      return callback(null, true);
    }
    
    // Vercel domains: allow all *.vercel.app subdomains
    let url: URL;
    try {
      url = new URL(origin);
    } catch {
      return callback(Object.assign(new Error("Not allowed by CORS"), { status: 403 }));
    }
    if (url.hostname.endsWith(".vercel.app")) {
      return callback(null, true);
    }

    // Orbstack domains: allow all *.orb.local (Docker dev containers)
    if (url.hostname.endsWith(".orb.local")) {
      return callback(null, true);
    }

    // Custom domains: check CORS_ORIGINS env var
    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    
    if (process.env.NODE_ENV === "production") {
      logger.warn({ origin }, "CORS origin rejected");
    }
    callback(Object.assign(new Error("Not allowed by CORS"), { status: 403 }));
  },
  credentials: true
});
// The app's own pages load module scripts with an Origin header; a same-host request is not cross-origin (BUG-074).
app.use((req, res, next) => isSameHostOrigin(req.headers.origin, req.headers.host, req.protocol) ? next() : corsMiddleware(req, res, next));

const publicMcpRouter = createPublicMcpRouter();
if (publicMcpRouter) app.use(publicMcpRouter);

// Global rate limiter — 200 req/min per IP
const globalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests, please try again later" },
});
app.use("/api", globalLimiter);

// Feedback is public, so keep Telegram relay abuse below the global API limit.
const feedbackLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many feedback submissions, please try again later" },
});
app.use("/api/feedback", feedbackLimiter);

const authRateLimiters = createAuthRateLimiters();

// AI proxy rate limiter — 30 req/min per IP (guest mode is unauthenticated)
const aiProxyLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "AI request limit exceeded, please try again later" },
});
app.use("/api/ai/proxy", aiProxyLimiter);

// Upload rate limiter — 20 req/min per IP
const uploadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Upload limit exceeded, please try again later" },
});
app.use("/api/upload", uploadLimiter);

app.use(express.json({
  limit: "50mb",
  verify: (req, _res, buffer) => {
    if (req.url?.split("?")[0] === "/api/control-plane/events") (req as any).rawBody = buffer;
  },
}));
app.use(express.urlencoded({ limit: "50mb", extended: true }));
app.use(cookieParser());

// Auth limits run after body parsing so local login can use email+IP keys.
app.use("/api/login", authRateLimiters.localIp);
app.use("/api/login", authRateLimiters.localIpBackoff);
app.use("/api/login", authRateLimiters.localCredential);
app.use("/api/login", authRateLimiters.localCredentialBackoff);
app.use("/api/sso/login", authRateLimiters.ssoIp, authRateLimiters.ssoIpBackoff);
app.use("/api/sso/callback", authRateLimiters.ssoIp, authRateLimiters.ssoIpBackoff);
app.use("/api/sso/link", authRateLimiters.localIp, authRateLimiters.localIpBackoff);

// Response field name conversion: Prisma returns camelCase, but frontend expects
// snake_case (matching the original Supabase API format). This middleware intercepts
// res.json() and converts all object keys from camelCase to snake_case.
function camelToSnake(obj: unknown): unknown {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj !== 'object') return obj;
  if (obj instanceof Date) return obj;
  if (Array.isArray(obj)) return obj.map(camelToSnake);

  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    const snakeKey = key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
    result[snakeKey] = camelToSnake(value);
  }
  return result;
}

app.use((_req, res, next) => {
  // These newer routes use camelCase natively on both sides.
  if (_req.path.startsWith('/api/accounts') || _req.path.startsWith('/api/catalogs') || _req.path.startsWith('/api/storage') || _req.path.startsWith('/api/teams')) {
    return next();
  }
  const originalJson = res.json.bind(res);
  res.json = function (body: unknown) {
    return originalJson(camelToSnake(body));
  } as typeof res.json;
  next();
});

// Structured request logging (via Pino)
app.use(httpLogger);

app.use("/api", (req, res, next) => {
  const path = req.originalUrl.split("?")[0];
  if (["/api/auth-config", "/api/login", "/api/logout", "/api/me", "/api/control-plane/events"].includes(path)) {
    return next();
  }
  checkSupabase(req, res, next);
});

// Hold document writes while this browser is signed in to a different SaaS account (CLD-012).
app.use("/api", accountMatchGuard);

app.get("/api/health", (_req, res) => {
  const mem = process.memoryUsage();
  const usedMb = mem.rss / 1024 / 1024;
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    uptimeSec: Math.floor(process.uptime()),
    memoryMB: Math.round(usedMb * 10) / 10
  });
});

// Lightweight readiness endpoint to verify server is up for desktop/dev CI
app.get("/api/ready", (_req, res) => {
  res.json({ ready: true, timestamp: new Date().toISOString() });
});

app.get("/api/mcp/client-config", authenticate, async (_req, res) => {
  const installMode = getInstallMode();
  if (installMode !== "desktop" && installMode !== "cli") {
    res.json(getPublicMcpClientConfig());
    return;
  }

  try {
    const launch = getRuntimeMcpLaunch();
    if (!launch) {
      res.status(503).json({ error: "The MCP launcher is not available in this development build." });
      return;
    }
    // Copied configs use the stable shim too, so they survive moving or updating the app (ERD-008).
    const stable = await ensureLauncherShim(launch, createConnectEnv());
    res.json({ mode: installMode, transport: "stdio", server_name: mcpServerName(), ...stable, platform: process.platform });
  } catch (error) {
    if (!(error instanceof McpConnectError)) logger.error({ err: error }, "MCP launcher setup failed");
    res.status(500).json({ error: "The MCP launcher configuration is invalid." });
  }
});

// Update-check diagnostic log endpoint — frontend posts structured events
// so failures can be diagnosed from the server log.
app.post("/api/log/update", (req, res) => {
  const { level, extra, timestamp } = req.body || {};
  logger.info({
    client_level: typeof level === "string" ? level : "info",
    client_timestamp: typeof timestamp === "string" ? timestamp : null,
    client_details: redactLogValue(extra),
  }, "Client update diagnostic received");
  res.json({ ok: true });
});

// Version check endpoint — CLI checks npm registry, all others check GitHub releases.

// Runtime version — passed by CLI/Docker via APP_VERSION env var.
// npm exposes the package version when the server is started through npm.
let versionCache: { version: string; fetchedAt: number; source: string } | null = null;
const VERSION_CACHE_TTL = 60 * 60 * 1000; // 1 hour

app.get("/api/version/current", (_req, res) => {
  const current = process.env.APP_VERSION || process.env.npm_package_version || "0.0.0";
  res.json({ current });
});

app.get("/api/version/latest", async (_req, res) => {
  const installMode = process.env.ERD_INSTALL_MODE || "web";
  const isCli = installMode === "cli";

  try {
    // Return cached value if fresh
    if (versionCache && Date.now() - versionCache.fetchedAt < VERSION_CACHE_TTL) {
      res.json({
        latest: versionCache.version,
        source: versionCache.source,
        cachedAt: new Date(versionCache.fetchedAt).toISOString(),
      });
      return;
    }

    // CLI: fetch from npm registry. Non-CLI: fetch from GitHub releases.
    if (isCli) {
      const resp = await fetch("https://registry.npmjs.org/erdbpro/latest");
      if (!resp.ok) {
        res.json({ latest: null, source: "npm", error: `NPM registry returned ${resp.status}` });
        return;
      }
      const json = await resp.json() as any;
      const version = json?.version || "";
      if (!version) {
        res.json({ latest: null, source: "npm", error: "No version in NPM response" });
        return;
      }

      versionCache = { version, fetchedAt: Date.now(), source: "npm" };
      res.json({ latest: version, source: "npm", cachedAt: new Date().toISOString() });
    } else {
      // GitHub — existing logic
      const response = await fetch(
        "https://api.github.com/repos/hadziqmtqn/erd-builder-pro/releases/latest",
        { headers: { Accept: "application/vnd.github+json", "User-Agent": "erd-builder-pro" } }
      );

      if (!response.ok) {
        res.json({ latest: null, source: "github", error: `GitHub API returned ${response.status}` });
        return;
      }

      const data = await response.json() as any;
      const tag = data?.tag_name || "";
      // Strip leading 'v' if present
      const version = tag.startsWith("v") ? tag.slice(1) : tag;

      versionCache = { version, fetchedAt: Date.now(), source: "github" };
      res.json({ latest: version, source: "github", cachedAt: new Date().toISOString() });
    }
  } catch (err: any) {
    // Return cached value even if expired, as fallback
    if (versionCache) {
      res.json({
        latest: versionCache.version,
        source: "cache-fallback",
        cachedAt: new Date(versionCache.fetchedAt).toISOString(),
      });
      return;
    }
    res.json({ latest: null, source: "error", error: err?.message || "Unknown error" });
  }
});

app.use("/api", authRouter);
app.use("/api/control-plane", controlPlaneRouter);
app.use("/api", oauthConsentRouter);
app.use("/api/teams", teamsRouter);
app.use("/api/users", usersRouter);
app.use("/api/license", (await import("./routes/license/index.js")).default);
app.use("/api/diagrams", diagramsRouter);
app.use("/api/db-clients", dbClientsRouter);
app.use("/api/repositories", repositoriesRouter);
app.use("/api/projects", projectsRouter);
app.use("/api/search", searchRouter);
app.use("/api/notes", notesRouter);
app.use("/api/drawings", drawingsRouter);
app.use("/api/flowcharts", flowchartsRouter);
app.use("/api/backups", backupsRouter);
app.use("/api/ai", aiRouter);
app.use("/api/ai/settings", aiSettingsRouter);
app.use("/api/ai/chat", aiChatRouter);
app.use("/api/ai/rules", (await import("./routes/ai-rules/index.js")).default);
app.use("/api", feedbackRouter);
app.use("/api", storageUsageRouter);
app.use("/api", trialSurveyRouter);
app.use("/api", notificationsRouter);
app.use("/api", commonRouter);
app.use("/api/guest", guestImportRouter);
app.use("/api/desktop", desktopImportRouter);
app.use("/api", connectionsRouter);
app.use("/api/mcp/local", mcpClientsRouter);
app.use("/api/storage", storageRouter);
app.use("/api/entity-changes", entityChangesRouter);

// ── Auto-backup scheduler (desktop mode) ──
initAutoBackupScheduler().catch((err) => {
  logger.error({ err }, "Failed to init auto-backup scheduler");
});

app.use("/api", (req, res) => {
  res.status(404).json({ error: `API route not found: ${req.originalUrl}` });
});

export default app;
