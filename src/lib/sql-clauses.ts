import { parseTypeModifiers } from './column-metadata.js';
import { withoutOwnTypeCasts, wrappedLiteral } from './sql-casts.js';
import { SqlTokenStream, tokensToText, type SqlToken } from './sql-lexer.js';

export interface ParsedColumn {
  name: string;
  type: string;
  is_array?: boolean;
  is_pk: boolean;
  is_nullable: boolean;
  is_unique: boolean;
  default_value: string | null;
  enum_values?: string;
  comment?: string;
  max_length?: number | null;
  numeric_precision?: number | null;
  numeric_scale?: number | null;
}

export interface ParsedTableConstraint {
  type: 'PRIMARY_KEY' | 'FOREIGN_KEY' | 'CHECK';
  name: string | null;
  columns: string[];
  expression?: string;
  refTable?: string;
  refColumns?: string[];
  onDelete?: string | null;
  onUpdate?: string | null;
}

/** An index, or a UNIQUE constraint, which every database keeps as a unique index. */
export interface ParsedIndex {
  name: string | null;
  columns: string[];
  is_unique: boolean;
  algorithm: string | null;
}

export interface ParsedTableDetails {
  constraints: ParsedTableConstraint[];
  indexes: ParsedIndex[];
}

export interface ParsedTable extends ParsedTableDetails {
  name: string;
  columns: ParsedColumn[];
  comment: string | null;
}

export interface ParsedSchema {
  tables: ParsedTable[];
  alterFks: {
    sourceTable: string;
    sourceCols: string[];
    targetTable: string;
    targetCols: string[];
    name: string | null;
    onDelete?: string | null;
    onUpdate?: string | null;
  }[];
  alterAddColumns: {
    tableName: string;
    columns: ParsedColumn[];
  }[];
}

const OPERATOR = /^[-+*/|%=<>!~^&@#?]$/;
const CAST_TYPE_WORDS = ['VARYING', 'PRECISION', 'WITH', 'WITHOUT', 'TIME', 'ZONE'];
/** pg_dump casts every literal to the type of its own column, which adds nothing to the ERD. */
const LITERAL_CAST = /^('(?:[^']|'')*'|NULL)::[\w\s."]+(?:\([\d\s,]*\))?(?:\[\])*$/i;

export function cleanIdentifier(id: string): string {
  return id.replace(/["`[\]]/g, '').trim().toLowerCase();
}

/** Reads `name`, `schema.name` or `schema.table.column` into its parts. */
export function parsePath(stream: SqlTokenStream): string[] {
  const parts: string[] = [];
  do {
    if (stream.matchName()) parts.push(cleanIdentifier(stream.next()!.value));
  } while (stream.consumeSymbol('.'));
  return parts;
}

export function parseTableName(stream: SqlTokenStream): string {
  return parsePath(stream).pop() ?? '';
}

/**
 * Reads `(a, b DESC, c(20))` into the column names. An index on an expression such as `(lower(a))`
 * returns none: the ERD can only point an index at columns.
 */
function parseColumnList(stream: SqlTokenStream): string[] {
  const list = new SqlTokenStream(stream.readGroup());
  const columns: string[] = [];
  while (!list.eof()) {
    const isPrefix = list.matchSymbol('(', 1) && list.peek(2)?.type === 'NUMBER';
    if (!list.matchName() || (list.matchSymbol('(', 1) && !isPrefix)) return [];
    columns.push(cleanIdentifier(list.next()!.value));
    list.skipItem();
    if (!list.consumeSymbol(',')) break;
  }
  return columns;
}

function parseOperand(stream: SqlTokenStream): void {
  if (stream.matchSymbol('(')) {
    stream.readGroup();
    return;
  }
  const isName = stream.matchName();
  stream.next();
  if (!isName) return;
  while (stream.consumeSymbol('.')) stream.next();
  // b'0' and DATE '2026-01-01', or the arguments of a function.
  if (stream.peek()?.type === 'STRING') stream.next();
  else stream.readGroup();
  if (stream.peek()?.raw.startsWith('[')) stream.next();
}

/** Writes the MySQL string "it's" as 'it''s'. Its backslash escapes mean the same there and stay as written. */
function inSingleQuotes(raw: string): string {
  return `'${raw.slice(1, -1).replace(/\\.|""|'/gs, part => ({ '""': '"', "'": "''" })[part] ?? part)}'`;
}

/** Reads the value after DEFAULT as written: a literal or a call, with its casts and operators. */
export function parseDefault(stream: SqlTokenStream): string | null {
  const start = stream.position;
  const atOperator = () => stream.peek()?.type === 'SYMBOL' && OPERATOR.test(stream.peek()!.value);
  do {
    while (atOperator() || stream.matchSymbol('.')) stream.next();
    if (stream.atItemEnd()) break;
    parseOperand(stream);
    while (stream.matchSymbol(':') && stream.matchSymbol(':', 1)) {
      stream.next();
      stream.next();
      parsePath(stream);
      while (stream.matchWord(...CAST_TYPE_WORDS) || stream.matchSymbol('(') || stream.peek()?.raw.startsWith('[')) {
        if (stream.matchSymbol('(')) stream.readGroup();
        else stream.next();
      }
    }
  } while (atOperator());

  const tokens = withoutOwnTypeCasts(stream.since(start));
  // MySQL also accepts "text" as a string. A column name is not allowed here in any dialect.
  if (tokens.length === 1 && tokens[0].type === 'QUOTED') return inSingleQuotes(tokens[0].raw);
  const literal = wrappedLiteral(tokens);
  if (literal) return literal;
  return tokensToText(tokens).replace(LITERAL_CAST, '$1').replace(/^null$/i, 'NULL')
    // The ERD keeps no precision for a time, and MySQL refuses CURRENT_TIMESTAMP(3) on a column without it.
    // MariaDB writes empty parentheses, which PostgreSQL refuses.
    .replace(/^current_timestamp\(\d*\)$/i, 'CURRENT_TIMESTAMP').replace(/^now\(\d+\)$/i, 'now()') || null;
}

/** Reads `(expression)` without the second pair of parentheses that pg_dump and MySQL put around it. */
function parseCheck(stream: SqlTokenStream): string {
  let tokens: SqlToken[] = stream.readGroup();
  for (;;) {
    const wrapped = new SqlTokenStream(tokens);
    const inside = wrapped.readGroup();
    if (inside.length === 0 || !wrapped.eof()) return tokensToText(withoutOwnTypeCasts(tokens));
    tokens = inside;
  }
}

/** Reads the text of a comment. Line breaks become spaces, because DBML takes the next line of a note for a column. */
export function parseComment(stream: SqlTokenStream): string | null {
  stream.consumeSymbol('=');
  if (stream.atItemEnd()) return null;
  if (stream.matchName() && stream.peek(1)?.type === 'STRING') stream.next();
  const token = stream.next();
  return token?.type === 'STRING' || token?.type === 'QUOTED' ? token.value.replace(/\s*[\r\n]+\s*/g, ' ').trim() : null;
}

function parseReference(stream: SqlTokenStream) {
  const action = (): string => {
    const words = [stream.next()?.value ?? ''];
    if (/^(set|no)$/i.test(words[0])) words.push(stream.next()?.value ?? '');
    return words.join(' ').toLowerCase();
  };
  const reference = {
    refTable: parseTableName(stream),
    refColumns: parseColumnList(stream),
    onDelete: null as string | null,
    onUpdate: null as string | null,
  };
  for (;;) {
    if (stream.consumeWords('MATCH')) stream.next();
    else if (stream.consumeWords('ON', 'DELETE')) reference.onDelete = action();
    else if (stream.consumeWords('ON', 'UPDATE')) reference.onUpdate = action();
    else return reference;
  }
}

/** Reads `USING BTREE`. DBML has no index types besides btree and hash, so the others are left out. */
function parseIndexType(stream: SqlTokenStream): string | null {
  if (!stream.consumeWords('USING')) return null;
  const type = stream.next()?.value.toLowerCase() ?? '';
  return type === 'btree' || type === 'hash' ? type : null;
}

/** Reads `[name] [USING type] (columns) [USING type]` after KEY, INDEX or UNIQUE. */
function parseInlineIndex(stream: SqlTokenStream, constraintName: string | null, isUnique: boolean): ParsedIndex {
  const index: ParsedIndex = { name: constraintName, columns: [], is_unique: isUnique, algorithm: null };
  while (!stream.atItemEnd() && !stream.matchSymbol('(')) {
    if (stream.matchWord('USING')) index.algorithm = parseIndexType(stream);
    else if (stream.matchWord('NULLS', 'NOT', 'DISTINCT', 'CLUSTERED', 'NONCLUSTERED')) stream.next();
    else index.name = stream.next()!.value;
  }
  index.columns = parseColumnList(stream);
  index.algorithm = parseIndexType(stream) ?? index.algorithm;
  return index;
}

/** `KEY name (col)` is a MySQL index, but `key varchar(50)` is a PostgreSQL column. */
function looksLikeIndex(stream: SqlTokenStream): boolean {
  const at = stream.matchWordAt(1, 'KEY', 'INDEX') ? 2 : 1;
  if (stream.matchSymbol('(', at) || stream.matchWordAt(at, 'USING')) return true;
  return stream.matchName(at) && (stream.matchWordAt(at + 1, 'USING')
    || (stream.matchSymbol('(', at + 1) && (stream.matchName(at + 2) || stream.matchSymbol('(', at + 2))));
}

/**
 * Reads one constraint or index of CREATE TABLE or ALTER TABLE … ADD into `details`.
 * Returns false, with nothing consumed, when the item is a column.
 */
export function parseTableConstraint(stream: SqlTokenStream, details: ParsedTableDetails): boolean {
  let name: string | null = null;
  const isConstraint = stream.consumeWords('CONSTRAINT');
  // MySQL allows CONSTRAINT without a name.
  if (isConstraint && !stream.matchWord('PRIMARY', 'UNIQUE', 'CHECK', 'FOREIGN')) name = stream.next()?.value ?? null;

  if (stream.consumeWords('PRIMARY', 'KEY')) {
    const { columns } = parseInlineIndex(stream, name, true);
    if (columns.length > 0) details.constraints.push({ type: 'PRIMARY_KEY', name, columns });
  } else if (stream.consumeWords('FOREIGN', 'KEY')) {
    if (stream.matchName()) name = name ?? stream.peek()!.value;
    while (!stream.atItemEnd() && !stream.matchSymbol('(')) stream.next();
    const columns = parseColumnList(stream);
    if (stream.consumeWords('REFERENCES')) {
      details.constraints.push({ type: 'FOREIGN_KEY', name, columns, ...parseReference(stream) });
    }
  } else if (stream.consumeWords('CHECK')) {
    const expression = parseCheck(stream);
    if (expression) details.constraints.push({ type: 'CHECK', name, columns: [], expression });
  } else if (stream.matchWord('UNIQUE') || (stream.matchWord('KEY', 'INDEX') && looksLikeIndex(stream))) {
    const isUnique = stream.consumeWords('UNIQUE');
    if (stream.matchWord('KEY', 'INDEX')) stream.next();
    const index = parseInlineIndex(stream, name, isUnique);
    if (index.columns.length > 0) details.indexes.push(index);
  } else {
    // Not part of the ERD: a FULLTEXT or SPATIAL index cannot be created as a plain one on the
    // TEXT and geometry columns it is made for, and EXCLUDE and LIKE describe no column.
    return isConstraint || stream.matchWord('LIKE')
      || (stream.matchWord('FULLTEXT', 'SPATIAL', 'EXCLUDE') && looksLikeIndex(stream));
  }
  return true;
}

function parseDataType(stream: SqlTokenStream): { type: string; enumValues: string } {
  let type = stream.next()?.value ?? 'VARCHAR';
  // pg_dump writes varchar(n) as character varying(n).
  if (/^char(acter)?$/i.test(type) && stream.consumeWords('VARYING')) type = 'character varying';
  let enumValues = '';
  if (stream.matchSymbol('(')) {
    const parameters = stream.readGroup();
    // The export puts these values between quotes as they are, so '' stays doubled.
    if (/^enum$/i.test(type)) enumValues = parameters.filter(token => token.type !== 'SYMBOL').map(token => token.raw.slice(1, -1)).join(', ');
    type += `(${parameters.map(token => token.raw).join('')})`;
  }
  while (stream.matchWord('UNSIGNED', 'ZEROFILL')) type += ` ${stream.next()!.value.toUpperCase()}`;
  return { type, enumValues };
}

/** Reads one column. Its foreign key, checks and named UNIQUE go into `details` with the ones of the table. */
export function parseColumn(stream: SqlTokenStream, details: ParsedTableDetails): ParsedColumn | null {
  if (!stream.matchName()) return null;
  const name = cleanIdentifier(stream.next()!.value);
  const { type, enumValues } = parseDataType(stream);
  const column: ParsedColumn = {
    name,
    type,
    is_pk: false,
    is_nullable: true,
    is_unique: false,
    default_value: null,
    enum_values: enumValues,
    ...parseTypeModifiers(type),
  };

  let constraintName: string | null = null;
  while (!stream.atItemEnd()) {
    if (stream.consumeWords('CONSTRAINT')) {
      constraintName = stream.next()?.value ?? null;
      continue;
    }
    if (stream.consumeWords('PRIMARY')) {
      column.is_pk = true;
      column.is_nullable = false;
    } else if (stream.consumeWords('NOT', 'NULL')) column.is_nullable = false;
    else if (stream.consumeWords('NULL')) column.is_nullable = true;
    else if (stream.consumeWords('UNIQUE')) {
      column.is_unique = true;
      if (constraintName) details.indexes.push({ name: constraintName, columns: [name], is_unique: true, algorithm: null });
    } else if (stream.consumeWords('CHECK')) {
      const expression = parseCheck(stream);
      if (expression) details.constraints.push({ type: 'CHECK', name: constraintName, columns: [], expression });
    } else if (stream.consumeWords('REFERENCES')) {
      const reference = parseReference(stream);
      if (reference.refTable && reference.refColumns.length > 0) {
        details.constraints.push({ type: 'FOREIGN_KEY', name: constraintName, columns: [name], ...reference });
      }
    } else if (stream.consumeWords('GENERATED', 'BY', 'DEFAULT')) continue;
    // `integer[]` and `integer ARRAY[4]`; the brackets in a default are read with the default.
    else if (stream.consumeWords('ARRAY') || stream.peek()?.raw.startsWith('[')) {
      column.is_array = true;
      if (stream.peek()?.raw.startsWith('[')) stream.next();
    }
    else if (stream.consumeWords('DEFAULT')) column.default_value = parseDefault(stream);
    else if (stream.consumeWords('ON', 'UPDATE')) parseDefault(stream);
    else if (stream.consumeWords('COLLATE')) parsePath(stream);
    else if (stream.consumeWords('COMMENT')) column.comment = parseComment(stream) ?? undefined;
    else if (stream.matchSymbol('(')) stream.readGroup();
    else stream.next();
    constraintName = null;
  }
  return column;
}

/** Reads a CREATE INDEX statement after the INDEX word. */
export function parseCreateIndex(stream: SqlTokenStream, isUnique: boolean): { tableName: string; index: ParsedIndex } {
  const index: ParsedIndex = { name: null, columns: [], is_unique: isUnique, algorithm: null };
  stream.consumeWords('CONCURRENTLY');
  stream.consumeWords('IF', 'NOT', 'EXISTS');
  if (!stream.matchWord('ON', 'USING')) index.name = stream.next()?.value ?? null;
  index.algorithm = parseIndexType(stream);
  stream.consumeWords('ON');
  stream.consumeWords('ONLY');
  const tableName = parseTableName(stream);
  index.algorithm = parseIndexType(stream) ?? index.algorithm;
  index.columns = parseColumnList(stream);
  while (!stream.atStatementEnd()) {
    // The ERD cannot hold the condition, and without it the values are not unique in the whole table.
    if (stream.consumeWords('WHERE')) index.is_unique = false;
    else if (stream.matchWord('USING')) index.algorithm = parseIndexType(stream) ?? index.algorithm;
    else if (stream.matchSymbol('(')) stream.readGroup();
    else stream.next();
  }
  return { tableName, index };
}
