import { isLineComment, lineComment, quoted, unclosedComment, type SqlToken } from './sql-reader-tokens.js';

const VERSION_COMMENT = /\/\*M?!\d*/y;

/** The reader of one MySQL token, for a connection with this `sql_mode`. */
export function mysqlToken(sqlMode: string) {
  const backslashEscapes = !/NO_BACKSLASH_ESCAPES/i.test(sqlMode);
  const quotedNames = /ANSI_QUOTES/i.test(sqlMode);

  return (sql: string, at: number): SqlToken | null => {
    switch (sql[at]) {
      case "'":
        return quoted(sql, at, backslashEscapes);
      case '"':
        return quoted(sql, at, backslashEscapes && !quotedNames);
      case '`':
        return quoted(sql, at, false);
      case '#':
        return lineComment(sql, at, /\n/g);
      case '-':
        // 1--1 is a calculation: the mark needs a space, a control character or the end of the file after it.
        return isLineComment(sql, at) && /^[\x00-\x20\x7f]?$/.test(sql.slice(at + 2, at + 3)) ? lineComment(sql, at, /\n/g) : null;
      case '/':
        return sql[at + 1] === '*' ? blockComment(sql, at) : null;
      default:
        return null;
    }
  };
}

function blockComment(sql: string, at: number): SqlToken {
  const close = sql.indexOf('*/', at + 2);
  if (close === -1) return unclosedComment(sql);
  VERSION_COMMENT.lastIndex = at;
  if (VERSION_COMMENT.test(sql)) return { kind: 'comment', end: VERSION_COMMENT.lastIndex, versionEnd: close };
  // In an optimizer hint, an end mark in quotes does not end the comment.
  const uncertain = sql[at + 2] === '+' && /['"`]/.test(sql.slice(at, close));
  return { kind: 'comment', end: close + 2, uncertain };
}
