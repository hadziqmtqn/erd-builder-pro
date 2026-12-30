import type { Backup } from "@prisma/client";
import { createReadStream, createWriteStream } from "node:fs";
import { stat, unlink } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import { BackupError } from "./backup-error.js";
import { logger } from "./logger.js";
import { startPostgresTool } from "./postgres-tools.js";
import { prisma } from "./prisma.js";
import { applySchemaMigrations, backfillUids } from "./startup-migration.js";

/** Writes the whole database to a gzipped SQL file and returns its size. A failed backup leaves no file. */
export async function dumpPostgres(outputPath: string): Promise<number> {
  const dump = startPostgresTool("pg_dump", []);
  let fileError: NodeJS.ErrnoException | undefined;
  const written = pipeline(dump.stdout, createGzip(), createWriteStream(outputPath)).catch((err) => {
    fileError = err;
    dump.stop();
  });
  try {
    const [tool] = await Promise.allSettled([dump.finished, written]);
    // A pg_dump that stops also cuts the file short, and a file that cannot be written also stops pg_dump: name the first.
    if (tool.status === "rejected" && (!fileError || fileError.code === "ERR_STREAM_PREMATURE_CLOSE")) throw tool.reason;
    if (fileError) {
      logger.error({ code: fileError.code }, "PostgreSQL backup file could not be written");
      throw new BackupError("The backup file could not be written.");
    }
    return (await stat(outputPath)).size;
  } catch (err) {
    await unlink(outputPath).catch(() => {});
    throw err;
  }
}

/**
 * Empties `public`, the schema of the app, and keeps the schema itself. DROP SCHEMA would need its owner, which the role
 * of the app often is not, and would take the rights of other roles with it. What an extension made stays.
 * Another connection that holds a table for 30 seconds stops the Restore instead of letting it wait forever.
 */
const EMPTY_SCHEMA = `
SET lock_timeout = '30s';
SET client_min_messages = warning;
SET search_path = '';
DO $$
DECLARE
  statements text;
BEGIN
  SELECT string_agg(format('DROP %s IF EXISTS public.%I CASCADE', CASE c.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW'
    WHEN 'f' THEN 'FOREIGN TABLE' WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, c.relname), ';' ORDER BY c.relkind = 'S')
  INTO statements FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
    AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e');
  IF statements IS NOT NULL THEN EXECUTE statements; END IF;

  SELECT string_agg(format('DROP ROUTINE IF EXISTS %s CASCADE', p.oid::regprocedure), ';')
  INTO statements FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace
    AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype IN ('e', 'i'));
  IF statements IS NOT NULL THEN EXECUTE statements; END IF;

  SELECT string_agg(format('DROP TYPE IF EXISTS %s CASCADE', t.oid::regtype), ';')
  INTO statements FROM pg_type t LEFT JOIN pg_class c ON c.oid = t.typrelid
  WHERE t.typnamespace = 'public'::regnamespace AND (t.typtype IN ('e', 'd', 'r') OR c.relkind = 'c')
    AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_type'::regclass AND d.objid = t.oid AND d.deptype = 'e');
  IF statements IS NOT NULL THEN EXECUTE statements; END IF;
END $$;`;

/** Lines about what EMPTY_SCHEMA keeps. They would change nothing, and only the owner may run them. */
const ABOUT_KEPT = /^(?:ALTER SCHEMA public OWNER TO |COMMENT ON SCHEMA public IS |(?:GRANT|REVOKE) .* ON SCHEMA public |COMMENT ON EXTENSION |ALTER DEFAULT PRIVILEGES )/;

/** Lines about the owner of an object and the rights of a role. */
const ABOUT_ROLES = /^(?:ALTER .+ OWNER TO |GRANT .+ TO |REVOKE .+ FROM |SET SESSION AUTHORIZATION ).+;$/;

/**
 * The role of a backup can be gone, or be one that the app may not act for since DATABASE_URL has another user. The
 * object then belongs to the role of the app, which can use it, so this is no reason to refuse the content.
 */
const ifRoleAllows = (line: string) =>
  `DO $erdbpro$ BEGIN ${line} EXCEPTION WHEN undefined_object OR insufficient_privilege OR invalid_parameter_value THEN NULL; END $erdbpro$;`;

const OPENING = /--|['"]|(?<![\w$])\$(?:[^\W\d]\w*)?\$/g;

/** The mark that ends the text, name or function body in which a line stops, or "" between them. `open` is that of the line before. */
function openQuote(line: string, open: string): string {
  let at = 0;
  while (true) {
    if (open) {
      const end = line.indexOf(open, at);
      if (end === -1) return open;
      at = end + open.length;
    }
    OPENING.lastIndex = at;
    const next = OPENING.exec(line);
    if (!next || next[0] === "--") return "";
    open = next[0];
    at = OPENING.lastIndex;
  }
}

/**
 * Copies a pg_dump file line by line, except the lines about the schema itself. Rows, texts and function bodies go
 * through untouched, whatever their lines look like. It fails when the end is missing: psql takes the end of a file for
 * the end of the rows, so it would save half of them without an error.
 */
async function* restorableLines(chunks: AsyncIterable<string>) {
  let unfinished = "";
  let inRows = false;
  let quote = "";
  let complete = false;

  const convert = (line: string): string => {
    if (inRows) {
      inRows = line !== "\\.";
      return line;
    }
    const inside = quote !== "";
    quote = openQuote(line, quote);
    if (inside) return line;
    if (line.startsWith("COPY ") && line.endsWith(" FROM stdin;")) inRows = true;
    else if (line === "-- PostgreSQL database dump complete") complete = true;
    else if (ABOUT_KEPT.test(line)) return "";
    else if (ABOUT_ROLES.test(line)) return ifRoleAllows(line);
    // pg_dump writes the timeouts it knows itself; an older server refuses the ones it does not know.
    return line.replace(/^SET (\w+_timeout) = 0;$/, "SELECT pg_catalog.set_config(name, '0', false) FROM pg_catalog.pg_settings WHERE name = '$1';");
  };

  for await (const chunk of chunks) {
    const lines = chunk.split("\n");
    lines[0] = unfinished + lines[0];
    unfinished = lines.pop()!;
    if (lines.length > 0) yield `${lines.map(convert).join("\n")}\n`;
  }
  if (unfinished) yield convert(unfinished);
  if (inRows || !complete) throw new BackupError("The backup file is damaged or incomplete.");
}

/** Unpacks a backup into the file that `restorePostgres` runs. Nothing has touched the database when this fails. */
export async function writeRestoreScript(backupPath: string, scriptPath: string): Promise<void> {
  try {
    // latin1 keeps every byte as it is, whatever the encoding of the database.
    await pipeline(createReadStream(backupPath), createGunzip().setEncoding("latin1"), restorableLines, createWriteStream(scriptPath, "latin1"));
  } catch (err: any) {
    if (String(err?.code).startsWith("Z_")) throw new BackupError("The backup file is damaged or incomplete.");
    throw err;
  }
}

/** Replaces the content of the database in one transaction: after any error it is as it was before. */
export async function restorePostgres(scriptPath: string): Promise<void> {
  const psql = startPostgresTool("psql", [
    "--no-psqlrc", "--quiet", "--set=ON_ERROR_STOP=1", "--single-transaction", `--command=${EMPTY_SCHEMA}`, `--file=${scriptPath}`,
  ]);
  psql.stdout.resume();
  await psql.finished;
}

/**
 * A backup of an older version brings its older tables back, so they get the same update as at the start of the server.
 * The list of backups describes files on the disk and not the content of the database: it stays as it was before the
 * Restore, or the safety backup would be missing from it.
 */
export async function finishPostgresRestore(backups: Backup[]): Promise<void> {
  await applySchemaMigrations();
  await backfillUids();
  if (!prisma) return;
  const users = new Set((await prisma.user.findMany({ select: { id: true } })).map((user) => user.id));
  const kept = backups.filter((backup) => !backup.userId || users.has(backup.userId));
  await prisma.$transaction([prisma.backup.deleteMany(), prisma.backup.createMany({ data: kept })]);
  if (kept.length < backups.length) {
    logger.warn({ count: backups.length - kept.length }, "Backups of users that are not in the restored database left the list; their files are still on the disk");
  }
}
