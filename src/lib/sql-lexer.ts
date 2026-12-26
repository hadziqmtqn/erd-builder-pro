export interface SqlToken {
  /** WORD is an unquoted name or keyword; QUOTED is "name", `name` or [name]. */
  type: 'WORD' | 'QUOTED' | 'STRING' | 'NUMBER' | 'SYMBOL';
  /** The text without its quotes and escapes. */
  value: string;
  /** The text as written in the SQL. */
  raw: string;
  /** Whitespace or a comment comes before the token. */
  spaced: boolean;
}

// `#>` is a PostgreSQL JSON operator; every other `#` outside quotes starts a MySQL comment.
const GAP = /(?:\s+|--[^\n]*|#(?!>)[^\n]*|\/\*[\s\S]*?(?:\*\/|$))+/y;
const WORD = /[A-Za-z_][\w$]*/y;
const NUMBER = /0[xX][\da-fA-F]+|\d[\d.]*(?:[eE][+-]?\d+)?/y;
const PLAIN_TEXT = /[^'"`\]\\]+/y;
const CLOSING_QUOTE: Record<string, string> = { "'": "'", '"': '"', '`': '`', '[': ']' };
const ESCAPED: Record<string, string> = { n: '\n', r: '\r', t: '\t' };

function readQuoted(sql: string, start: number, backslashEscapes: boolean): { value: string; end: number; isClosed: boolean } {
  const close = CLOSING_QUOTE[sql[start]];
  let value = '';
  let pos = start + 1;
  while (pos < sql.length) {
    PLAIN_TEXT.lastIndex = pos;
    const text = PLAIN_TEXT.exec(sql)?.[0] ?? sql[pos];
    if (text === '\\' && backslashEscapes && pos + 1 < sql.length) {
      value += ESCAPED[sql[pos + 1]] ?? sql[pos + 1];
      pos += 2;
    } else if (text !== close) {
      value += text;
      pos += text.length;
    } else if (close !== ']' && sql[pos + 1] === close) {
      value += close;
      pos += 2;
    } else {
      return { value, end: pos + 1, isClosed: true };
    }
  }
  return { value, end: pos, isClosed: false };
}

/** What only MySQL writes (the group), or only PostgreSQL. */
const DIALECT_MARK = /(`|\/\*!|\bAUTO_INCREMENT\b|\bENGINE\s*=)|::["a-z]|\bCOMMENT\s+ON\b|\bpg_catalog\b/gi;
const STICKY_MARK = new RegExp(DIALECT_MARK.source, 'iy');

/** Finds where the text, comment, word or character at `pos` ends. */
function stepOver(sql: string, pos: number, backslashEscapes: boolean): { end: number; isClosed: boolean } {
  const char = sql[pos];
  if (CLOSING_QUOTE[char]) return readQuoted(sql, pos, backslashEscapes && (char === "'" || char === '"'));
  for (const pattern of [GAP, WORD]) {
    pattern.lastIndex = pos;
    const text = pattern.exec(sql)?.[0];
    if (text) return { end: pos + text.length, isClosed: true };
  }
  return { end: pos + 1, isClosed: true };
}

function closesEveryText(sql: string, start: number, backslashEscapes: boolean): boolean {
  for (let pos = start; pos < sql.length;) {
    const { end, isClosed } = stepOver(sql, pos, backslashEscapes);
    if (!isClosed) return false;
    pos = end;
  }
  return true;
}

/**
 * PostgreSQL reads a backslash in '…' as a plain character, so 'C:\' ends there. In MySQL it escapes the quote.
 * The first mark outside comments and texts decides. When a text with such a backslash comes before any mark, the
 * reading that closes every text is right, or else the first mark after it.
 */
function isPostgres(sql: string): boolean {
  for (let pos = 0; pos < sql.length;) {
    STICKY_MARK.lastIndex = pos;
    const mark = STICKY_MARK.exec(sql);
    if (mark) return !mark[1];

    const { end } = stepOver(sql, pos, true);
    if (end !== stepOver(sql, pos, false).end) {
      const closesInPostgres = closesEveryText(sql, pos, false);
      if (closesInPostgres !== closesEveryText(sql, pos, true)) return closesInPostgres;
      DIALECT_MARK.lastIndex = pos;
      const later = DIALECT_MARK.exec(sql);
      if (later) return !later[1];
      break;
    }
    pos = end;
  }
  return sql.includes('"');
}

/** Splits SQL into tokens. Comments are dropped, but never from inside a quoted text. */
export function tokenizeSql(sql: string): SqlToken[] {
  const tokens: SqlToken[] = [];
  const mysqlEscapes = !isPostgres(sql);
  let pos = 0;
  let spaced = false;

  const matchAt = (pattern: RegExp) => {
    pattern.lastIndex = pos;
    return pattern.exec(sql)?.[0];
  };
  const push = (type: SqlToken['type'], value: string, end: number) => {
    tokens.push({ type, value, raw: sql.slice(pos, end), spaced });
    pos = end;
    spaced = false;
  };

  while (pos < sql.length) {
    const gap = matchAt(GAP);
    if (gap) {
      pos += gap.length;
      spaced = true;
      continue;
    }

    const char = sql[pos];
    if (CLOSING_QUOTE[char]) {
      // E'…' has backslash escapes in PostgreSQL too.
      const isEscapeString = char === "'" && !spaced && /^e$/i.test(tokens[tokens.length - 1]?.raw ?? '');
      const escapes = (char === "'" || char === '"') && (mysqlEscapes || isEscapeString);
      const { value, end } = readQuoted(sql, pos, escapes);
      push(char === "'" ? 'STRING' : 'QUOTED', value, end);
      continue;
    }

    const word = matchAt(WORD);
    const number = word ? undefined : matchAt(NUMBER);
    if (word) push('WORD', word, pos + word.length);
    else if (number) push('NUMBER', number, pos + number.length);
    else push('SYMBOL', char, pos + 1);

    // pg_dump writes the rows of a table as plain text, from `COPY … FROM stdin;` up to a line with `\.`
    if (char === ';' && /^from stdin ?;$/i.test(tokensToText(tokens.slice(-3)))) {
      const end = sql.indexOf('\n\\.', pos);
      pos = end === -1 ? sql.length : end + 3;
    }
  }
  return tokens;
}

/** Puts tokens back together on one line, without the comments between them. */
export function tokensToText(tokens: SqlToken[]): string {
  return tokens.map((token, index) => `${token.spaced && index > 0 ? ' ' : ''}${token.raw}`).join('');
}

/**
 * Rewrites the names in quotes and keeps everything else as written, also what looks like a name inside a text.
 * `replace` gets a name without and with its quotes.
 */
export function replaceQuotedNames(sql: string, replace: (name: string, quoted: string) => string): string {
  const mysqlEscapes = !isPostgres(sql);
  const parts: string[] = [];
  for (let pos = 0; pos < sql.length;) {
    // E'…' has backslash escapes in PostgreSQL too. A `[` opens an array, which can hold names.
    const escapes = mysqlEscapes || /(?:^|\W)e$/i.test(sql.slice(Math.max(0, pos - 2), pos));
    const end = sql[pos] === '[' ? pos + 1 : stepOver(sql, pos, escapes).end;
    parts.push(sql.slice(pos, end));
    pos = end;
  }
  // Next to `names`, "…" is a MySQL text.
  const quote = parts.some(part => part[0] === '`') ? '`' : '"';
  return parts.map(part => (part[0] === quote ? replace(readQuoted(part, 0, false).value, part) : part)).join('');
}

export class SqlTokenStream {
  private tokens: SqlToken[];
  private idx = 0;

  constructor(tokens: SqlToken[]) {
    this.tokens = tokens;
  }

  get position(): number {
    return this.idx;
  }

  eof(): boolean {
    return this.idx >= this.tokens.length;
  }

  peek(offset = 0): SqlToken | undefined {
    return this.tokens[this.idx + offset];
  }

  next(): SqlToken | undefined {
    return this.tokens[this.idx++];
  }

  since(position: number): SqlToken[] {
    return this.tokens.slice(position, this.idx);
  }

  matchName(offset = 0): boolean {
    const type = this.peek(offset)?.type;
    return type === 'WORD' || type === 'QUOTED';
  }

  /** True when the token is one of these words, unquoted and in any case. */
  matchWord(...words: string[]): boolean {
    return this.matchWordAt(0, ...words);
  }

  matchWordAt(offset: number, ...words: string[]): boolean {
    const token = this.peek(offset);
    return token?.type === 'WORD' && words.includes(token.value.toUpperCase());
  }

  /** Consumes the whole phrase, such as `ON DELETE`, or nothing. */
  consumeWords(...phrase: string[]): boolean {
    if (!phrase.every((word, offset) => this.matchWordAt(offset, word))) return false;
    this.idx += phrase.length;
    return true;
  }

  matchSymbol(symbol: string, offset = 0): boolean {
    const token = this.peek(offset);
    return token?.type === 'SYMBOL' && token.value === symbol;
  }

  consumeSymbol(symbol: string): boolean {
    if (!this.matchSymbol(symbol)) return false;
    this.idx += 1;
    return true;
  }

  /** True where a statement ends, also when its semicolon is missing. */
  atStatementEnd(): boolean {
    return this.eof() || this.matchSymbol(';') || this.matchWord('CREATE')
      || (this.matchWord('ALTER') && this.matchWordAt(1, 'TABLE'))
      || (this.matchWord('COMMENT') && this.matchWordAt(1, 'ON'));
  }

  /** True where a column, a constraint or an ALTER TABLE action ends. */
  atItemEnd(): boolean {
    return this.matchSymbol(',') || this.matchSymbol(')') || this.atStatementEnd();
  }

  /** Consumes a balanced `( … )` and returns the tokens inside; nothing when there is no `(`. */
  readGroup(): SqlToken[] {
    if (!this.consumeSymbol('(')) return [];
    const start = this.idx;
    for (let depth = 1; !this.eof(); this.idx += 1) {
      if (this.matchSymbol('(')) depth += 1;
      else if (this.matchSymbol(')') && (depth -= 1) === 0) {
        const inside = this.since(start);
        this.idx += 1;
        return inside;
      }
    }
    return this.since(start);
  }

  /** Skips the rest of a column, a constraint or an ALTER TABLE action. */
  skipItem(): void {
    while (!this.atItemEnd()) {
      if (this.matchSymbol('(')) this.readGroup();
      else this.idx += 1;
    }
  }

  skipStatement(): void {
    while (!this.eof() && !this.consumeSymbol(';')) this.idx += 1;
  }
}
