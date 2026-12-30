import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDesktopMode } from "./config.js";
import { logger } from "./logger.js";
import { prisma } from "./prisma.js";
import { seedAIProviders } from "./seed-ai-providers.js";
import { applySchemaMigrations } from "./startup-migration.js";

const here = path.dirname(fileURLToPath(import.meta.url));
/** Beside the bundled server in Desktop and CLI. A server that runs from source, as in Docker, has the one in scripts/. */
const schemaSqlPath = [path.resolve(here, "schema.sql"), path.resolve(here, "../../scripts/schema.sql")].find((file) => fs.existsSync(file));

/**
 * For desktop mode (SQLite): if the offline migration didn't run (e.g. first
 * launch before the fix), ensure tables exist by applying schema.sql directly
 * via Prisma raw SQL. This is a fallback — the offline migration script is the
 * primary path.
 */
export async function ensureDatabaseTables(): Promise<boolean> {
  if (!prisma || !isDesktopMode()) {
    if (!prisma) {
      logger.error("ensureDatabaseTables: prisma is null — better-sqlite3 native addon likely failed to load (ABI mismatch). Check dist-server/node_modules/better-sqlite3/build/Release/better_sqlite3.node");
    }
    return false;
  }

  try {
    // Quick probe: does the users table exist?
    await prisma.$queryRawUnsafe("SELECT 1 FROM users LIMIT 1");
    // Table exists — database is ready, signal caller
    return true;
  } catch {
    // Table doesn't exist — try to create from schema.sql
    logger.info("Users table not found — attempting to create from schema.sql");
  }

  if (!schemaSqlPath) {
    logger.warn({ folder: here }, "schema.sql not found — cannot create tables");
    return false;
  }
  await applySchemaSql(schemaSqlPath);
  return true;
}

/**
 * Brings the database up to this version: at the start of the server, and after a Restore, because a backup of an older
 * version brings its older tables back (BUG-213).
 */
export async function updateDatabase(): Promise<void> {
  await applySchemaMigrations();

  // ensureDatabaseTables() skips schema.sql once the users table exists, so a database created by an older release
  // never got the tables and indexes added since (BUG-057). Apply it again now that the migrations above have
  // added the columns those indexes use. In Docker the entrypoint ran prisma db push before the start; a Restore needs it.
  if (isDesktopMode() && schemaSqlPath) await applySchemaSql(schemaSqlPath);

  // Seed only after schema self-heal; fresh Desktop databases otherwise have
  // no ai_providers table when this first runs.
  await seedAIProviders();
}

/** Runs schema.sql statement by statement, skipping tables and indexes that already exist. */
async function applySchemaSql(schemaSqlPath: string): Promise<void> {
  const db = prisma;
  if (!db) return;
  const sql = fs.readFileSync(schemaSqlPath, "utf8");
  // Strip SQL comments (-- CreateTable, -- CreateIndex) BEFORE splitting by ";"
  // because the schema.sql format puts "-- CreateTable" on the line before each
  // CREATE TABLE statement. Splitting first then filtering by startsWith("--")
  // would incorrectly remove the entire statement.
  const statements = sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  // IF NOT EXISTS skips what is already there. Without it each existing table and index raised an error that Prisma
  // logs as prisma:error, about a hundred lines on every Desktop start (BUG-057).
  const countObjects = async () => Number(((await db.$queryRawUnsafe(
    "SELECT count(*) AS n FROM sqlite_master WHERE type IN ('table', 'index')",
  )) as { n: number | bigint }[])[0]?.n ?? 0);
  const before = await countObjects();
  for (const stmt of statements) {
    try {
      await db.$executeRawUnsafe(stmt.replace(/^CREATE (UNIQUE INDEX|INDEX|TABLE) /, "CREATE $1 IF NOT EXISTS ") + ";");
    } catch (err: any) {
      // Ignore "already exists" errors for idempotency
      if (err?.message?.includes("already exists")) continue;
      logger.warn({ err: err?.message, stmt: stmt.substring(0, 80) }, "Schema statement failed");
    }
  }

  const created = (await countObjects()) - before;
  if (created > 0) logger.info({ created }, "Database tables and indexes created from schema.sql");
}
