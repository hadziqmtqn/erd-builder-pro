import type { SqlStatement } from "./sql-reader.js";

const REFUSED = "Only table import SQL is supported";
const EXPORT_AGAIN = "Nothing was imported. Export the file again with pg_dump --inserts --no-owner --no-privileges.";

// A name as pg_dump writes it, and the same name inside a value.
const NAME = '(?:[a-z_][a-z0-9_]*|"(?:[^"]|"")+")';
const NAME_IN_VALUE = `(?:[a-z_][a-z0-9_]*|"(?:[^"']|""|'')+")`;

const TABLE_STATEMENT = /^(?:comment\s+on\s+(?:table|column|index|constraint|sequence)|(?:create|alter|drop)\s+sequence|create\s+unlogged\s+(?:table|sequence)|alter\s+index|start\s+transaction)\b/i;

const SETTING = /^set\s+(\w+)\s*=\s*(.+)$/i;
// These settings decide what the file gives.
const RUN = new Map([
  ["search_path", new RegExp(`^${NAME}(?:, ${NAME})*$`)],
  ["xmloption", /^(?:content|document)$/],
  ["row_security", /^(?:on|off)$/],
  ["default_tablespace", new RegExp(`^(?:''|${NAME})$`)],
  ["default_table_access_method", /^(?:[a-z_]\w*|"[a-z_]\w*")$/],
  ["default_with_oids", /^false$/],
]);
// These do not: the import reads the file in its own way, and the time limits are those of the connection.
const NOT_RUN = new Map([
  ["statement_timeout", /^\d+$/],
  ["lock_timeout", /^\d+$/],
  ["idle_in_transaction_session_timeout", /^\d+$/],
  ["transaction_timeout", /^\d+$/],
  ["client_encoding", /^'[\w-]+'$/],
  ["standard_conforming_strings", /^on$/],
  ["check_function_bodies", /^(?:true|false)$/],
  ["client_min_messages", /^\w+$/],
]);
const EMPTY_SEARCH_PATH = "SELECT pg_catalog.set_config('search_path', '', false)";
const SETVAL = new RegExp(`^SELECT pg_catalog\\.setval\\('(${NAME_IN_VALUE}(?:\\.${NAME_IN_VALUE})?)', -?\\d+, (?:true|false)\\)$`);
// Every database has these. An older pg_dump writes them all the same.
const ALREADY_THERE = new RegExp(`^(?:CREATE EXTENSION IF NOT EXISTS "?plpgsql"? WITH SCHEMA "?pg_catalog"?`
  + `|COMMENT ON EXTENSION "?plpgsql"? IS 'PL/pgSQL procedural language'|COMMENT ON SCHEMA "?public"? IS 'standard public schema')$`);

/**
 * What to run for a statement that only a PostgreSQL file has, '' for nothing, or undefined when it may not be run.
 * Settings and SELECT statements are only accepted in the way that pg_dump writes them, and end with the transaction.
 */
export function postgresSql(text: string): string | undefined {
  if (TABLE_STATEMENT.test(text)) return text;
  if (SETVAL.test(text)) return text;
  if (text === EMPTY_SEARCH_PATH) return EMPTY_SEARCH_PATH.replace("false", "true");
  if (ALREADY_THERE.test(text)) return "";
  const [, name = "", value = ""] = SETTING.exec(text) ?? [];
  const setting = name.toLowerCase();
  if (NOT_RUN.get(setting)?.test(value)) return "";
  if (!RUN.get(setting)?.test(value)) return undefined;
  // PostgreSQL 11 and older do not have it, and psql goes on without it.
  if (setting === "default_table_access_method") {
    return `SELECT pg_catalog.set_config(name, '${value.replace(/"/g, "")}', true) FROM pg_catalog.pg_settings WHERE name = '${setting}'`;
  }
  return `SET LOCAL ${setting} = ${value}`;
}

/** Throws for a file with rows after COPY … FROM stdin. Comes before any other check, because those rows are not SQL but are read as SQL. */
export function refuseCopyRows(statements: SqlStatement[]) {
  if (statements.some(({ code }) => /^copy\b[^]*\bfrom\s+stdin\b/i.test(code))) throw new Error(`${REFUSED}, not rows in the COPY format. ${EXPORT_AGAIN}`);
}

/** The message for a statement that may not be run. It goes to the log too, so it has no values in it. */
export function postgresRefusal({ code }: SqlStatement) {
  if (/^(?:grant|revoke|alter\s+default\s+privileges)\b/i.test(code)) return `${REFUSED}, not GRANT and REVOKE. ${EXPORT_AGAIN}`;
  const start = /^[^'"\r\n]*/.exec(code)![0].slice(0, 80).replace(/[\s(]+$/, "");
  return `${REFUSED}. Nothing was imported, because the file also has: ${start} …`;
}

/** Throws for a UTF-8 file that names another character set, because nothing in it tells which of the two its letters are in. */
export function assertPostgresCharset(statements: SqlStatement[]) {
  const named = statements.map(({ text }) => /^set\s+client_encoding\s*=\s*'(.+)'$/i.exec(text)?.[1]).find(charset => charset && !/^utf-?8$/i.test(charset));
  if (!named || !statements.some(({ text }) => /[^\x00-\x7f]/.test(text))) return;
  throw new Error(`The file sets the character set ${named}, but its text is UTF-8, so it is not clear which letters it means. Nothing was imported. Export it again with pg_dump --encoding=UTF8.`);
}

/** Runs one statement. PostgreSQL refuses a second one in an extended query. */
async function runStatement(client: any, text: string) {
  try {
    await client.query({ text, queryMode: "extended" });
  } catch (err: any) {
    // The role may not be there, or the user may not give it a table.
    if (/^alter\s.*\sowner\s+to\s+(?:"[^"]+"|[^\s"']+)$/is.test(text)) throw new Error(`${err.message}. ${EXPORT_AGAIN}`);
    throw err;
  }
}

/** Runs all statements or none, and ends the session. In the pool, the next request would get what the file has changed in it. */
export async function runPostgresImport(client: any, statements: string[]) {
  await client.query("BEGIN");
  try {
    // The way the file was read and checked.
    await client.query("SET LOCAL standard_conforming_strings = on");
    for (const text of statements) {
      const sequence = SETVAL.exec(text)?.[1].replace(/''/g, "'");
      // ROLLBACK does not undo setval, except on a sequence that this transaction has restarted (PostgreSQL 10 and newer).
      if (sequence) await runStatement(client, `ALTER SEQUENCE ${sequence} RESTART`);
      await runStatement(client, text);
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    void client.end();
  }
}
