import type { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { isLocalPostgres, isPlaygroundMode } from "./config.js";
import path from "node:path";
import { createRequire } from "node:module";
import { logger } from "./logger.js";

const require = createRequire(import.meta.url);

declare global {
  // eslint-disable-next-line no-var
  var __prisma: PrismaClient | undefined;
  // eslint-disable-next-line no-var
  var __prismaWarmed: boolean | undefined;
}

function isSqliteUrl(url: string): boolean {
  return url.startsWith("file:") || url.endsWith(".db");
}

function resolveDatabaseUrl(): string {
  if (!process.env.DATABASE_URL) {
    return `file:${path.resolve(process.cwd(), "data.db")}`;
  }
  return process.env.DATABASE_URL;
}

function withPostgresSessionTimezone(baseUrl: string): string {
  try {
    const url = new URL(baseUrl);
    // Prisma's PostgreSQL adapter normalizes timestamptz as UTC. Keep the
    // session in UTC so the adapter does not discard a local offset.
    url.searchParams.set("options", "-c TimeZone=UTC");
    return url.toString();
  } catch {
    return baseUrl;
  }
}

function buildPrismaPgOptions(): { connectionString: string } {
  const baseUrl = resolveDatabaseUrl();

  if (isLocalPostgres()) {
    return { connectionString: withPostgresSessionTimezone(baseUrl) };
  }

  // Supabase PostgreSQL: limit connection pool to avoid exhausting
  // Supabase's 15-connection pooler limit when multiple Vercel instances run.
  try {
    const url = new URL(baseUrl);
    if (!url.searchParams.has("connection_limit")) {
      url.searchParams.set("connection_limit", "10");
    }
    if (!url.searchParams.has("pgbouncer")) {
      url.searchParams.set("pgbouncer", "true");
    }
    return { connectionString: withPostgresSessionTimezone(url.toString()) };
  } catch {
    return { connectionString: baseUrl };
  }
}

type PrismaClientConstructor = new (options: {
  adapter: PrismaPg | PrismaBetterSqlite3;
  log: ("warn" | "error")[];
  omit?: Record<string, { lastSave: true }>;
}) => PrismaClient;

/** Only the save services need this column (`last-save.ts`), so no answer carries it. They name it in `select`. */
const WITHOUT_LAST_SAVE = { diagram: { lastSave: true }, note: { lastSave: true }, drawing: { lastSave: true }, flowchart: { lastSave: true } } as const;

function runtimePrismaClient(): PrismaClientConstructor {
  const url = resolveDatabaseUrl();
  // Keep each package name literal: Vercel ships only the packages its file tracer can read from the code.
  const client = isSqliteUrl(url)
    ? require("@erdbpro/prisma-sqlite")
    : isLocalPostgres()
      ? require("@erdbpro/prisma-pg-local")
      : require("@erdbpro/prisma-pg-supabase");

  return client.PrismaClient as PrismaClientConstructor;
}

function createPrismaClient(): PrismaClient {
  const url = resolveDatabaseUrl();
  const adapter = isSqliteUrl(url)
    ? new PrismaBetterSqlite3({ url })
    : new PrismaPg(buildPrismaPgOptions());

  const Client = runtimePrismaClient();
  return new Client({
    adapter,
    log: process.env.NODE_ENV === "development"
      ? ["warn", "error"]
      : ["error"],
    ...((isSqliteUrl(url) || isLocalPostgres()) && { omit: WITHOUT_LAST_SAVE }),
  });
}

let prisma: PrismaClient | null = null;

try {
  // The Playground keeps every file in the visitor's browser, so it never opens a database (ERD-012.1).
  if (!isPlaygroundMode()) prisma = globalThis.__prisma ?? createPrismaClient();
  globalThis.__prisma = prisma ?? undefined;

  // Warm up the Prisma connection pool on startup so the first page load
  // doesn't pay the cold-start penalty of establishing connections.
  if (prisma && !globalThis.__prismaWarmed) {
    globalThis.__prismaWarmed = true;
    const url = resolveDatabaseUrl();
    if (prisma && !isSqliteUrl(url)) {
      prisma.$queryRawUnsafe("SELECT 1").catch(() => {});
    }
  }
} catch (err) {
  logger.error({ err }, "Failed to initialize Prisma client");
  // CRITICAL: DO NOT throw here. A Prisma init failure must NOT crash the
  // Node.js server process. The server should start without Prisma so that
  // health-check endpoints (/api/me, etc.) can return graceful error responses
  // instead of the frontend seeing a hanging connection.
  // When prisma is null, all route handlers will safely return errors.
  prisma = null;
}

export { prisma };
export default prisma;
