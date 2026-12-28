import { readSettings, type MySqlSession, type MySqlSetting } from './mysql-settings.js';
import { mysqlToken } from './sql-reader-mysql.js';
import { closingQuote, isLineComment, lineComment, quoted, unclosedComment, type SqlToken } from './sql-reader-tokens.js';

export type SqlDialect = 'mysql' | 'postgresql' | 'sqlite';

export type SqlStatement = {
  /** What to send to the database: the statement without the comments before it. A MySQL SET has no comments in it either. */
  text: string;
  /** `text` with its values, quoted names and comments blanked out; the same length as `text`. */
  code: string;
  /** The `sql_mode` that a MySQL statement was read in. */
  sqlMode: string;
  /** The settings of a MySQL SET statement. Empty if MySQL may find other settings in it. */
  settings?: MySqlSetting[];
};

export type SqlReading = {
  /** The whole file with its values, quoted names and comments blanked out; the same length as the file. */
  code: string;
  statements: SqlStatement[];
  /** The database may read this file differently than `code` shows. Check the raw text instead. */
  uncertain: boolean;
};

const SEMICOLON = 59;
const COLON = 58;
const EQUALS = 61;
const TILDE = 126;
const SPACE = 32;

const isWordStart = (c: number) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95 || c >= 128;
const isSet = (sql: string, at: number) => /^set\b/i.test(sql.slice(at, at + 4));
const isWordPart = (c: number) => isWordStart(c) || (c >= 48 && c <= 57) || c === 36;

/** The value starting at an E'…': its parts on the next lines have backslash escapes too. */
function postgresEscapeValue(sql: string, start: number): SqlToken {
  let end = closingQuote(sql, start + 1, true);
  while (end !== -1) {
    let next = end;
    let newLine = false;
    for (;;) {
      if (isLineComment(sql, next)) next = lineComment(sql, next, /[\n\r]/g).end;
      else if (/[ \t\n\r\f\v]/.test(sql[next] ?? '')) {
        newLine ||= sql[next] === '\n' || sql[next] === '\r';
        next += 1;
      } else break;
    }
    if (!newLine || sql[next] !== "'") return { kind: 'quoted', end };
    end = closingQuote(sql, next, true);
  }
  return { kind: 'quoted', end: sql.length, uncertain: true };
}

// pg_dump writes these lines for psql. Any other line for psql stays a statement, and PostgreSQL refuses it.
const PSQL_LINE = /(?<![^\n])\\(?:un)?restrict [A-Za-z0-9]+(?=\r?\n|$)/y;

function psqlLine(sql: string, at: number): SqlToken | null {
  PSQL_LINE.lastIndex = at;
  return PSQL_LINE.test(sql) ? { kind: 'comment', end: PSQL_LINE.lastIndex } : null;
}

function postgresComment(sql: string, start: number): SqlToken {
  const marks = /\/\*|\*\//g;
  marks.lastIndex = start + 2;
  let depth = 1;
  for (let mark = marks.exec(sql); mark; mark = marks.exec(sql)) {
    depth += mark[0] === '/*' ? 1 : -1;
    if (depth === 0) return { kind: 'comment', end: marks.lastIndex };
  }
  return unclosedComment(sql);
}

function postgresToken(sql: string, at: number): SqlToken | null {
  switch (sql[at]) {
    case "'":
    case '"':
      return quoted(sql, at, false);
    case 'e':
    case 'E':
      return sql[at + 1] === "'" ? postgresEscapeValue(sql, at) : null;
    case '-':
      return isLineComment(sql, at) ? lineComment(sql, at, /[\n\r]/g) : null;
    case '/':
      return sql[at + 1] === '*' ? postgresComment(sql, at) : null;
    case '\\':
      return psqlLine(sql, at);
    case '$': {
      const tag = /\$(?:[a-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/iy;
      tag.lastIndex = at;
      const mark = tag.exec(sql)?.[0];
      if (!mark) return null;
      const close = sql.indexOf(mark, at + mark.length);
      return close === -1
        ? { kind: 'quoted', end: sql.length, uncertain: true }
        : { kind: 'quoted', end: close + mark.length };
    }
    default:
      return null;
  }
}

function sqliteToken(sql: string, at: number): SqlToken | null {
  switch (sql[at]) {
    case "'":
    case '"':
    case '`':
      return quoted(sql, at, false);
    case '[': {
      const close = sql.indexOf(']', at);
      return close === -1 ? { kind: 'quoted', end: sql.length, uncertain: true } : { kind: 'quoted', end: close + 1 };
    }
    case '-':
      return isLineComment(sql, at) ? lineComment(sql, at, /\n/g) : null;
    case '/': {
      if (sql[at + 1] !== '*') return null;
      const close = sql.indexOf('*/', at + 2);
      return close === -1 ? unclosedComment(sql) : { kind: 'comment', end: close + 2 };
    }
    case '$':
    case '@':
    case '#':
    case ':': {
      // The name of a variable can go on in parentheses, where a quote or semicolon is part of it: @a(').
      const variable = /[$@#:](?:[\w$\u0080-\uffff]|::)*/y;
      variable.lastIndex = at;
      variable.test(sql);
      const end = variable.lastIndex;
      return { kind: 'word', end, uncertain: end > at + 1 && sql[end] === '(' };
    }
    default:
      return null;
  }
}

/**
 * Splits a SQL file into statements and hides its values, quoted names and comments, by the rules of the database that
 * will run it. Those differ: 'C:\' ends at its second quote in PostgreSQL and SQLite, but not in MySQL.
 *
 * PostgreSQL is read with `standard_conforming_strings` on, its default. `sqlMode` is the `sql_mode` of a MySQL connection,
 * and the reading follows the SET statements that change it. MySQL has to read the text in a character set
 * where no quote, backslash or space is part of a longer character: UTF-8, or latin1 with one character per byte.
 */
export function readSql(type: SqlDialect, sql: string, sqlMode = ''): SqlReading {
  const masked = new Uint16Array(sql.length);
  for (let i = 0; i < sql.length; i += 1) masked[i] = sql.charCodeAt(i);
  let tokenAt = type === 'mysql' ? mysqlToken(sqlMode) : type === 'postgresql' ? postgresToken : sqliteToken;
  const found: (Omit<SqlStatement, 'code'> & { from: number })[] = [];
  const session: MySqlSession = { sqlMode, variables: new Map() };
  let uncertain = sql.includes('\0');
  let start = -1;
  let at = 0;
  // The end of the MySQL version comment being read, whose content stays in the code: /*!50100 PARTITION BY … */
  let versionEnd = -1;
  // The first code of a statement that is still inside version comments. Of those, only /*!40101 SET … */ is a statement.
  let versionStart = -1;
  let unsure = false;

  const finish = (end: number) => {
    const from = start === -1 && isSet(sql, versionStart) ? versionStart : start;
    if (type === 'mysql' && isSet(sql, from)) {
      const setCode = decode(masked.subarray(from, end));
      // A server skips the version comments of a newer one. Without the comments, it reads what is read here.
      const text = sql.slice(from, end).replace(/[^]/g, (character, i) => (setCode[i] === ' ' ? ' ' : character)).trimEnd();
      unsure ||= session.sqlMode === null && text.includes('\\');
      const settings = readSettings(text, setCode.slice(0, text.length), session);
      found.push({ from, text, sqlMode, settings: unsure ? [] : settings });
      if (session.sqlMode === null) unsure = true;
      else {
        sqlMode = session.sqlMode;
        tokenAt = mysqlToken(sqlMode);
      }
    } else if (from !== -1) found.push({ from, text: sql.slice(from, end).trimEnd(), sqlMode });
    uncertain ||= unsure;
    unsure = false;
    start = versionStart = -1;
  };

  while (at < sql.length) {
    if (at === versionEnd) {
      masked.fill(SPACE, at, at + 2);
      at += 2;
      versionEnd = -1;
      continue;
    }
    const c = masked[at];
    if (c === SEMICOLON) {
      if (versionEnd === -1) finish(at);
      else unsure = true;
      at += 1;
      continue;
    }
    if (c <= SPACE || (start === -1 && c >= 128 && /\s/.test(sql[at]))) {
      at += 1;
      continue;
    }
    const token = tokenAt(sql, at);
    if (token?.uncertain) unsure = true;
    if (token && versionEnd !== -1 && (token.end > versionEnd || token.versionEnd)) {
      // A server that skips the version comment ends it at the first end mark, a server that runs it does not.
      unsure = true;
      at += 1;
      continue;
    }
    if (token?.kind === 'comment') {
      masked.fill(SPACE, at, token.end);
      versionEnd = token.versionEnd ?? versionEnd;
      at = token.end;
      continue;
    }
    if (start === -1 && versionEnd === -1) start = at;
    if (versionStart === -1) versionStart = at;
    // An assignment inside a statement, such as SELECT @a:=1, can change any variable.
    if (c === COLON && masked[at + 1] === EQUALS) for (const name of session.variables.keys()) session.variables.set(name, null);
    if (token?.kind === 'quoted') {
      masked.fill(TILDE, at + 1, token.end - 1);
      if (!'\'"`['.includes(sql[at])) masked[at] = masked[token.end - 1] = 39;
      at = token.end;
      continue;
    }
    if (token) {
      at = token.end;
      continue;
    }
    at += 1;
    if (isWordStart(c)) while (at < sql.length && isWordPart(masked[at])) at += 1;
  }
  finish(sql.length);

  const code = decode(masked);
  const statements = found.map(({ from, ...statement }) => ({ ...statement, code: code.slice(from, from + statement.text.length) }));
  return { code, statements, uncertain };
}

const decode = (units: Uint16Array) => new TextDecoder('utf-16le', { ignoreBOM: true }).decode(units);
