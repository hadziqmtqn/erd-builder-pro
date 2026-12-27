export type SqlToken = {
  kind: 'quoted' | 'comment' | 'word';
  /** The position after the token. */
  end: number;
  /** The database may read this token differently. */
  uncertain?: boolean;
  /** For the start of a MySQL version comment: the position of its end mark. */
  versionEnd?: number;
};

/** The position after the closing quote of the value or name at `start`, or -1. A doubled quote does not close it. */
export function closingQuote(sql: string, start: number, backslashEscapes: boolean): number {
  const quote = sql[start];
  let at = start + 1;
  if (backslashEscapes) {
    while (at < sql.length) {
      if (sql[at] === '\\') at += 2;
      else if (sql[at] !== quote) at += 1;
      else if (sql[at + 1] === quote) at += 2;
      else return at + 1;
    }
    return -1;
  }
  for (at = sql.indexOf(quote, at); at !== -1; at = sql.indexOf(quote, at + 2)) {
    if (sql[at + 1] !== quote) return at + 1;
  }
  return -1;
}

export function quoted(sql: string, start: number, backslashEscapes: boolean): SqlToken {
  const end = closingQuote(sql, start, backslashEscapes);
  return end === -1 ? { kind: 'quoted', end: sql.length, uncertain: true } : { kind: 'quoted', end };
}

/** A block comment without an end mark stays in the statements, so the rest of the file is not dropped without a word. */
export const unclosedComment = (sql: string): SqlToken => ({ kind: 'word', end: sql.length, uncertain: true });

export const isLineComment = (sql: string, at: number) => sql[at] === '-' && sql[at + 1] === '-';

/** The comment at `start` up to the line end that `lineEnd`, a global pattern, finds. */
export function lineComment(sql: string, start: number, lineEnd: RegExp): SqlToken {
  lineEnd.lastIndex = start;
  const found = lineEnd.exec(sql);
  return { kind: 'comment', end: found ? found.index : sql.length };
}
