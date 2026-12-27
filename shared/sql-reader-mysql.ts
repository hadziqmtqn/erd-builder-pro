import { isLineComment, lineComment, quoted, type SqlToken } from './sql-reader-tokens.js';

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
  if (close === -1) return { kind: 'comment', end: sql.length, uncertain: true };
  VERSION_COMMENT.lastIndex = at;
  if (VERSION_COMMENT.test(sql)) return { kind: 'comment', end: VERSION_COMMENT.lastIndex, versionEnd: close };
  // In an optimizer hint, an end mark in quotes does not end the comment.
  const uncertain = sql[at + 2] === '+' && /['"`]/.test(sql.slice(at, close));
  return { kind: 'comment', end: close + 2, uncertain };
}

const SETTING = /^(?:@@(?:session\.|global\.)?)?(?:foreign_key_checks|unique_checks|sql_log_bin|sql_notes|autocommit|time_zone|gtid_purged|character_set_(?:results|connection)|collation_[a-z_]+)\s*:?=/i;
const USER_VARIABLE = /^@[\w$.]+\s*:?=/;
// Every other client character set could read a quote or backslash as half of a character.
const CHARACTER_SET = /^(?:names\s*|(?:@@(?:session\.)?)?character_set_client\s*:?=\s*)(['"]?)(?:utf8|utf8mb3|utf8mb4|latin1|ascii|binary)\1(?:\s+collate\s+(['"]?)\w+\2)?$/i;
const SQL_MODE = /^(?:@@(?:session\.)?)?sql_mode\s*:?=\s*(['"])([a-z_, ]*)\1$/i;
// The modes that change quotes or escapes, and the old names for groups of modes with ANSI_QUOTES.
const READING_MODES = /NO_BACKSLASH_ESCAPES|\b(?:ANSI_QUOTES|ANSI|DB2|MAXDB|MSSQL|ORACLE|POSTGRESQL)\b/i;

/** Whether a SET statement can change how MySQL reads the statements after it. `code` is its masked text. */
export function settingChangesReading(text: string, code: string, sqlMode: string): boolean {
  let from = 3;
  // A comma inside a value is masked, so these are the commas between two settings.
  return code.slice(3).split(',').some(part => {
    const setting = text.slice(from, from + part.length).trim();
    const settingCode = part.trim();
    from += part.length + 1;
    if (SETTING.test(settingCode) || USER_VARIABLE.test(settingCode) || CHARACTER_SET.test(setting)) return false;
    const mode = SQL_MODE.exec(setting);
    return !mode || READING_MODES.test(mode[2]) || READING_MODES.test(sqlMode);
  });
}
