/** Writes text as an SQL string literal that the database reads back unchanged. */
export type SqlTextWriter = (text: unknown) => string;

const quoteText: SqlTextWriter = text => `'${String(text).replace(/'/g, "''")}'`;
const quoteTextWithBackslashes: SqlTextWriter = text => quoteText(String(text).replace(/\\/g, "\\\\"));

/**
 * MySQL reads a backslash in a string as an escape character, so `\'` would end the literal early and run the
 * text after it as SQL. A session with NO_BACKSLASH_ESCAPES, like PostgreSQL, takes a backslash literally.
 */
export function sqlTextWriter(type: string, mysqlSqlMode = ""): SqlTextWriter {
  const escapesBackslashes = type === "mysql" && !mysqlSqlMode.toUpperCase().split(",").includes("NO_BACKSLASH_ESCAPES");
  return escapesBackslashes ? quoteTextWithBackslashes : quoteText;
}
