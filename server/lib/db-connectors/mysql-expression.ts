const NAME_OR_TEXT = /`(?:``|[^`])*`|'(?:\\.|[^'\\])*'/gs;

const removeEscapes = (text: string) =>
  text.replace(/\\(.)/gs, (_escape, char: string) => ({ n: "\n", r: "\r", 0: "\0", Z: "\x1a" } as Record<string, string>)[char] ?? char);

/** Undoes UTF-8 that was read one byte per character (`Ã©` for `é`). Any other text stays as it is. */
function decodeUtf8Bytes(text: string) {
  if (!/[\x80-\xff]/.test(text) || /[^\x00-\xff]/.test(text)) return text;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(text, "latin1"));
  } catch {
    return text;
  }
}

/**
 * Gives the SQL of an expression that MySQL returns from information_schema, such as a check. MySQL escapes that text
 * once more than SHOW CREATE TABLE does (`_utf8mb4\'a\'`) and returns every UTF-8 byte as its own character. It also
 * always writes backslash escapes, which a session with NO_BACKSLASH_ESCAPES would read as plain backslashes.
 */
export function mysqlExpressionSql(text: string, sqlMode: string) {
  const isEscaped = !text.replace(/\\./gs, "").includes("'");
  const sql = isEscaped ? removeEscapes(decodeUtf8Bytes(text)) : text;
  if (!sqlMode.toUpperCase().split(",").includes("NO_BACKSLASH_ESCAPES")) return sql;
  return sql.replace(NAME_OR_TEXT, token => token.startsWith("'") ? `'${removeEscapes(token.slice(1, -1)).replace(/'/g, "''")}'` : token);
}

/** The text of an expression that is nothing but one string, such as `_utf8mb4'it\'s'`. */
export function mysqlTextOf(sql: string) {
  const text = sql.match(/^_(?:utf8(?:mb[34])?|latin1)'((?:\\.|[^'\\])*)'$/s)?.[1];
  return text === undefined ? null : removeEscapes(text);
}
