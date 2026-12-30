import type { Request as ExpressRequest, Response as ExpressResponse, NextFunction } from "express";
import { prisma } from "../../lib/prisma.js";
import { isDesktopMode, getInstallMode } from "../../lib/config.js";
import { encrypt, decrypt } from "../../lib/crypto.js";
import type { ConnectionInfo, DbType } from "../../lib/db-connectors/types.js";
import { normalizeConnectionSecurity } from "../../lib/db-connectors/security.js";
import { logger } from "../../lib/logger.js";

// ── Desktop-only guard ──
export function desktopOnly(_req: ExpressRequest, res: ExpressResponse, next: NextFunction) {
  const mode = getInstallMode();
  if (mode !== "desktop" && mode !== "cli") {
    return res.status(404).json({ error: "Not available" });
  }
  next();
}

// ── Helpers ──
interface ConnectionFields {
  type: string;
  host?: string | null;
  port?: number | null;
  user?: string | null;
  password?: string | null;
  database: string;
  environment?: string | null;
  safeMode?: string | null;
  sslMode?: string | null;
  sslCa?: string | null;
  sslCert?: string | null;
  sslKey?: string | null;
  queryTimeoutMs?: number | null;
}

/** For a stored connection: its password is encrypted. */
export function buildConnectionInfo(conn: ConnectionFields): ConnectionInfo {
  return buildTypedConnectionInfo({ ...conn, password: conn.password ? decrypt(conn.password) : null });
}

/** For a connection that was just typed into a form: its password is plain text (BUG-221). */
export function buildTypedConnectionInfo(conn: ConnectionFields): ConnectionInfo {
  return normalizeConnectionSecurity({
    type: conn.type as DbType,
    host: conn.host ?? undefined,
    port: conn.port ?? undefined,
    user: conn.user ?? undefined,
    password: conn.password || undefined,
    database: conn.database,
    environment: conn.environment as ConnectionInfo["environment"],
    safeMode: conn.safeMode as ConnectionInfo["safeMode"],
    sslMode: conn.sslMode as ConnectionInfo["sslMode"],
    sslCa: conn.sslCa ?? undefined,
    sslCert: conn.sslCert ?? undefined,
    sslKey: conn.sslKey ?? undefined,
    queryTimeoutMs: conn.queryTimeoutMs ?? undefined,
  });
}

export function buildAccountConnectionInfo(account: any, database: string): ConnectionInfo {
  return buildConnectionInfo({ ...account, database });
}

export function buildCatalogConnectionInfo(catalog: any): ConnectionInfo {
  return buildAccountConnectionInfo(catalog.account, catalog.databaseName);
}

export function maskPassword(obj: Record<string, unknown>): Record<string, unknown> {
  return { ...obj, password: (obj as any).password ? "***" : null };
}

// ── Auto-migration on first load ──
let migrationDone = false;
export async function runStartupMigration() {
  if (migrationDone || !prisma) return;
  migrationDone = true;
  try {
    // Only run in desktop mode (SQLite) where DbAccount/DbCatalog exist
    if (!isDesktopMode()) return;

    const legacyTableQuery = "SELECT name AS table_name FROM sqlite_master WHERE type = 'table' AND name = 'local_db_connections'";
    const tables = await prisma.$queryRawUnsafe(legacyTableQuery).catch(() => []) as { table_name: string }[];
    if (!tables || tables.length === 0) return;

    const oldConns = await prisma.$queryRawUnsafe("SELECT * FROM local_db_connections").catch(() => []) as any[];
    if (!oldConns || oldConns.length === 0) return;

    logger.info({ count: oldConns.length }, "Migrating legacy local connections");

    for (const conn of oldConns) {
      const existing = await (prisma as any).dbCatalog.findFirst({
        where: { account: { userId: conn.user_id }, databaseName: conn.database },
      });
      if (existing) continue;

      const account = await (prisma as any).dbAccount.create({
        data: {
          userId: conn.user_id,
          name: conn.name,
          type: conn.type,
          host: conn.host || "",
          port: conn.port ? Number(conn.port) : undefined,
          user: conn.user || "",
          password: conn.password ? encrypt(String(conn.password)) : "",
        },
      });

      const catalog = await (prisma as any).dbCatalog.create({
        data: { accountId: account.id, databaseName: conn.database, label: conn.name },
      });

      await (prisma as any).diagram.updateMany({
        where: { userId: conn.user_id, sourceConnectionId: conn.id },
        data: { sourceConnectionId: catalog.id },
      });
    }

    logger.info("Legacy local connection migration complete");
  } catch (err) {
    logger.error({ err }, "Legacy local connection migration failed (non-fatal)");
  }
}

// MCP owns stdout for JSON-RPC framing and must not run this legacy migration on import.
if (process.env.ERDBPRO_MCP_STDIO !== "1") runStartupMigration();
