import express from "express";
import path from "node:path";
import fs from "node:fs";
import app from "./index.js";
import { backfillUids } from "./lib/startup-migration.js";
import { ensureDatabaseTables, updateDatabase } from "./lib/database-update.js";
import { prisma } from "./lib/prisma.js";
import { logger } from "./lib/logger.js";
import { getInstallMode, isDesktopInstall, isDesktopMode, isPlaygroundMode, isSsoAuthMode, useLocalAuth } from "./lib/config.js";
import { MCP_CLIENT_IDS, createConnectEnv, ensureLauncherShim, getRuntimeMcpLaunch, mcpServerName } from "./mcp/client-connect.js";
import { refreshInstalledSkills } from "./mcp/skill-install.js";
import { startCloudAiConfigRefresh, startCloudAiUsageRetention } from "./lib/cloud-ai.js";
import { startCloudTelemetry } from "./lib/cloud-telemetry.js";
import { startStorageMaintenance } from "./lib/storage-maintenance.js";
import { startSelfHostCapacityReportScheduler } from "./lib/self-host-capacity-report.js";
import { setDbReady, setDbError } from "./lib/db-state.js";
import { attachCloudLiveSync } from "./lib/cloud-live-sync.js";
import { missingStaticAsset } from "./lib/missing-static-asset.js";
import { precompressedAsset } from "./lib/precompressed-asset.js";
import { exitWithApp } from "./lib/exit-with-app.js";

const PORT = parseInt(process.env.PORT || "3000", 10);
const isProd = process.env.NODE_ENV === "production";

// Start the HTTP server immediately so the frontend can connect.
// DB init, seeding, and backfill run AFTER listen() — the frontend polls
// /api/me which will return { db_ready: false } until initialization completes.
// This prevents the eternal "Connecting..." spinner on first launch.
//
// STATIC FILES MUST BE SERVED BEFORE DB INIT.
// Vite HashRouter needs index.html for all routes. If static middleware isn't
// registered yet, the frontend SPA can't load (GET / returns 404 from Express
// default handler) — user sees blank white screen, never gets to "Connecting...".
if (isProd) {
  const distPath = path.join(process.cwd(), "dist");
  if (fs.existsSync(distPath)) {
    logger.info({ dist_path: distPath }, "Serving static files");
    app.use("/assets", precompressedAsset(path.join(distPath, "assets")));
    app.use(express.static(distPath, { index: false }));
    app.use("/assets", missingStaticAsset);
    app.get("/{*splat}", (req, res, next) => {
      // Only serve index.html for HTML requests (not API calls)
      if (req.path.startsWith("/api/")) return next();
      // Also skip requests that already got served as static files
      if (req.path.includes(".") && !req.path.endsWith("/")) return next();
      res.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
      res.set("Pragma", "no-cache");
      res.set("Expires", "0");
      const html = fs.readFileSync(path.join(distPath, "index.html"), "utf8");
      const mode = process.env.ERD_INSTALL_MODE || "";
      // The CLI also names its system, so that a failed start points to the right log folder (ERD-014.23).
      const platform = mode === "cli" ? `;window.ERD_CLI_PLATFORM="${process.platform}"` : "";
      const injected = mode
        ? html.replace("</head>", `<script>window.ERD_INSTALL_MODE="${mode}"${platform}</script></head>`)
        : html;
      res.type("html").send(injected);
    });
  }
}

if (process.env.ERDBPRO_EXIT_WITH_APP === "1") exitWithApp();

const HOST = process.env.HOST || (isDesktopMode() ? "127.0.0.1" : "0.0.0.0");
const server = app.listen(PORT, HOST, () => {
  logger.info({ host: HOST, port: PORT }, "Server listening");
});
attachCloudLiveSync(server);

// Keep the stable MCP launcher shim pointing at this install, so AI clients connected earlier still start it
// after the app was moved or updated (ERD-008).
if (["desktop", "cli"].includes(getInstallMode())) {
  void (async () => {
    const launch = getRuntimeMcpLaunch();
    if (launch) await ensureLauncherShim(launch, createConnectEnv());
  })().catch((err) => logger.warn({ err }, "Could not update the MCP launcher shim"));
  // Skills installed by an earlier version follow the app's tool set (ERD-009.2).
  void refreshInstalledSkills(mcpServerName(), createConnectEnv(), MCP_CLIENT_IDS)
    .catch((err) => logger.warn({ err }, "Could not update the erdbpro Skill"));
}

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    logger.fatal({ err, port: PORT }, "Server port is already in use");
    process.exit(1);
  }
  logger.fatal({ err }, "Server error");
  process.exit(1);
});

// ── Async background initialization (non-blocking) ──
//
// Critical design:
//   - check DB readiness ONCE (no 60s retry loop — if better-sqlite3 fails
//     due to ABI mismatch, retrying is pointless)
//   - set dbReady = true IMMEDIATELY when tables exist, so /api/me can
//     start auto-login without waiting for seeding/backfill
//   - seeding (AI providers, admin user, uuid backfill) runs fire-and-forget
//     in the background after dbReady is set
//
// When better-sqlite3 ABI mismatch makes prisma null:
//   - ensureDatabaseTables() returns false immediately
//   - dbReady stays false forever (managed via setDbReady/setDbError in db-state.ts)
//   - /api/me returns { authenticated: false, db_error: true, message: "..." }
//   - frontend shows error card instead of eternal "Connecting..."

async function startup(): Promise<void> {
  if (isPlaygroundMode()) {
    logger.info("Playground mode: visitors are guests and no database is opened");
    return;
  }

  // Desktop: single DB readiness check (no retry — ABI mismatch won't heal)
  let dbOk = false;
  if (isDesktopMode()) {
    dbOk = await ensureDatabaseTables();
    logger.info({ ready: dbOk }, "Database readiness check completed");
  } else {
    dbOk = true;
  }

  if (dbOk) {
    // Schema migrations must finish before /api/me lets the UI load. Prisma
    // already expects these columns, so background ALTERs can race first load.
    await updateDatabase();

    // DB is functional — signal /api/me to start responding immediately.
    // This gets the frontend past "Connecting..." while background init runs.
    setDbReady();
    logger.info("Database ready; running background initialization");
    startSelfHostCapacityReportScheduler();
    startCloudAiConfigRefresh();
    startCloudAiUsageRetention();
    startCloudTelemetry();
    startStorageMaintenance();

    // Fire-and-forget: the rest of background init runs after /api/me works.
    // These can be async — uid backfill, migrations, etc.

    if (useLocalAuth() && prisma) {
      seedAdminUser().catch(err => logger.warn({ err }, "seedAdminUser failed (non-fatal)"));
    }

    backfillUids().catch(err => logger.warn({ err }, "backfillUids failed (non-fatal)"));
  } else {
    logger.error("[startup] Database NOT ready. prisma is likely null (better-sqlite3 ABI mismatch). /api/me will return db_error.");
    setDbError("better-sqlite3 native addon failed to load. See server-startup.log for details.");
    // dbReady stays false — frontend shows error after timeout.
  }
}

/**
 * Ensure Self-host (local PostgreSQL or Docker on SQLite) has an admin role from the existing database users.
 * Desktop/CLI admin bootstrapping is handled by ensureDesktopUser().
 * Cloud has no local SuperAdmin: administration belongs to the SaaS control plane.
 */
async function seedAdminUser(): Promise<void> {
  if (isDesktopInstall() || isSsoAuthMode()) return;

  const existingAdmin = await prisma!.user.findFirst({
    where: { isSuperAdmin: true } as any,
    select: { id: true },
  });
  if (existingAdmin) return;

  const firstUser = await prisma!.user.findFirst({
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (firstUser) {
    await prisma!.user.update({
      where: { id: firstUser.id },
      data: { isSuperAdmin: true } as any,
    });
    logger.info({ userId: firstUser.id }, "First local user promoted to super-admin");
  }
}

startup().catch((err) => {
  logger.error({ err }, "Startup failed");
});
