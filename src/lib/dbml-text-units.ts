import type { Node } from '@xyflow/react';
import type { Entity } from '@/types';
import { recommendedDBMLEnumName } from './dbml-utils.js';

/**
 * One line of DBML. What belongs together is one line, also when it runs over several: a string, a comment, a `[…]` list,
 * a header with the brace below it, and a note in braces.
 */
export interface DBMLLine {
  raw: string;
  /** The line without its comments. */
  code: string;
  comments: string[];
  /** How many braces it opens, less those it closes. */
  braces: number;
  /** What the line of a table or enum describes. Empty for a comment or a blank line. */
  key: string;
  /** Keys of the relations written in the line. */
  relations: string[];
}

/** A block with its braces, or one line outside them. */
export interface DBMLUnit {
  /** The first word in lower case, such as `table`, `enum`, `ref` or `tablegroup`. Empty for a comment or a blank line. */
  kind: string;
  /** The table, enum or relation the unit describes. Empty for everything the canvas does not hold. */
  key: string;
  lines: DBMLLine[];
}

/** Names in the user's text → names on the canvas, in lower case. */
export interface DBMLNames {
  /** By name and by alias. A deleted table is missing. */
  tables: Map<string, string>;
  /** By `<table on the canvas> <column in the text>`; only renamed columns. */
  columns: Map<string, string>;
  /** The table's name with its schema, as in `core.users`, by its name on the canvas, which holds no schema. */
  schemas: Map<string, string>;
  /** The key of each enum on the canvas, by its name there. */
  enums: Map<string, string>;
}

export const DBML_COMMENT_RE = /\/\/.*|\/\*[\s\S]*?\*\//g;
// As the parser reads them: a value can run over several lines, and a backslash escapes only its own quote. A closing
// quote has a separator behind it. Without that rule, a quote left open would end at the start of the next value.
const closed = (quote: string, separators = '') =>
  `${quote}(?:\\\\${quote}|[^${quote}])*${quote}(?=[\\s,/)}\\]${separators}]|$)`;
const quoted = (quote: string, separators = '') => `${closed(quote, separators)}|${quote}[^${quote}\\n]*${quote}`;
// Here a backslash escapes any character behind it, but two or more in a row escape nothing.
const TRIPLE_QUOTED = `'''(?:\\\\{2,}(?!\\\\)|\\\\[^\\\\]|[^\\\\])*?'''`;
const NAME_SEPARATORS = '.:([{';
/** A value or a name that can run over several lines, up to its closing quote. */
export const DBML_CLOSED_VALUE = [TRIPLE_QUOTED, closed("'"), closed('`'), closed('"', NAME_SEPARATORS)].join('|');
const VALUE = `${TRIPLE_QUOTED}|${quoted("'")}|${quoted('`')}`;
const VALUE_RE = new RegExp(VALUE, 'g');
// A value, a name or a comment is one token, so a brace, a `//` or a line break inside it is not read as DBML.
export const DBML_TOKEN_RE = new RegExp(`${VALUE}|${quoted('"', NAME_SEPARATORS)}|${DBML_COMMENT_RE.source}|[^'"\`/\\n()[\\]{}]+|[\\s\\S]`, 'g');
const NAME = '(?:"[^"\\n]*"|\\w+)';
export const DBML_PATH = `${NAME}(?:\\s*\\.\\s*${NAME})*`;
const COLUMN_RE = new RegExp(`^${NAME}`);
const TABLE_RE = new RegExp(`^(\\s*table\\s+)(${DBML_PATH})(?:\\s+as\\s+(${NAME}))?`, 'i');
const ENDPOINT = `(?:${NAME}\\s*\\.\\s*)*(?:${NAME}|\\([^)]*\\))`;
const RELATION_RE = new RegExp(`\\bref\\b(?:\\s+${DBML_PATH})?\\s*[:{]\\s*(${ENDPOINT})?\\s*(?:<>|[<>-])\\s*(${ENDPOINT})`, 'gi');
const NOTE_RE = /^\s*note\s*[:{]/i;

const spelledNamesIn = (code: string) => (code.match(/"[^"\n]*"|\w+/g) ?? []).map(name => name.replace(/"/g, ''));
const namesIn = (code: string) => spelledNamesIn(code).map(name => name.toLowerCase());
export const lastNameIn = (path: string) => namesIn(path).at(-1) ?? '';
const enumNameOf = (unit: DBMLUnit) => namesIn(unit.lines[0].code)[1];
export const textOf = (unit: DBMLUnit) => unit.lines.map(line => line.raw).join('\n');

/** What an index line names before its settings: columns, and expressions as they are written, in backticks. */
export function indexPartsIn(code: string): string[] {
  const tokens = [...code.matchAll(DBML_TOKEN_RE)].map(([token]) => token);
  const settings = tokens.indexOf('[');
  return tokens.slice(0, settings < 0 ? undefined : settings).flatMap(token => (token.startsWith('`') ? [token] : spelledNamesIn(token)));
}

export const tableNameIn = (code: string) => lastNameIn(TABLE_RE.exec(code)?.[2] ?? '');

export function readTableHeader(unit: DBMLUnit) {
  const [, , path = '', alias = ''] = TABLE_RE.exec(unit.lines[0].code) ?? [];
  return { path, name: lastNameIn(path), alias: lastNameIn(alias) };
}

/** Changes only the name in a table header, so its alias, settings and comment stay. */
export const renameTableHeader = (header: string, name: string) =>
  header.replace(TABLE_RE, (match, start: string, path: string) => start + name + match.slice(start.length + path.length));

/** Where the body of a block starts in the `raw` of its header: behind the brace that is not in a name or a comment. */
export function bodyStart(header: string): number {
  const brace = [...header.matchAll(DBML_TOKEN_RE)].find(([token]) => token === '{');
  return brace ? brace.index + 1 : header.length;
}

/** Splits DBML into lines. Joining every `raw` with line breaks gives the same text back. */
function splitLines(text: string): DBMLLine[] {
  const lines: DBMLLine[] = [];
  const emptyLine = (): DBMLLine => ({ raw: '', code: '', comments: [], braces: 0, key: '', relations: [] });
  let line = emptyLine();
  let brackets = 0;

  for (const [token] of text.matchAll(DBML_TOKEN_RE)) {
    if (token === '\n' && !brackets && !(line.braces > 0 && NOTE_RE.test(line.code))) {
      lines.push(line);
      line = emptyLine();
      continue;
    }
    if (/^[{'"]/.test(token) && !line.code.trim()) {
      // A brace goes on with the code above it, such as `Table users`, and so does a string below `Note:`.
      let from = lines.length - 1;
      while (from > 0 && !lines[from].code.trim()) from -= 1;
      if (from >= 0 && (token === '{' || /:\s*$/.test(lines[from].code))) {
        const parts = [...lines.splice(from), line];
        line = {
          ...parts[0],
          raw: parts.map(part => part.raw).join('\n'),
          code: parts.map(part => part.code).join('\n'),
          comments: parts.flatMap(part => part.comments),
        };
      }
    }
    line.raw += token;
    if (/^\/[/*]/.test(token)) {
      line.comments.push(token);
      line.code += ' ';
      continue;
    }
    line.code += token;
    if (token === '{') line.braces += 1;
    if (token === '}') line.braces -= 1;
    if (token === '[' || token === '(') brackets += 1;
    if (token === ']' || token === ')') brackets = Math.max(0, brackets - 1);
  }
  return [...lines, line];
}

/** Groups the lines into blocks, and single lines outside them. */
function splitUnits(text: string): DBMLUnit[] {
  const units: DBMLUnit[] = [];
  let braces = 0;
  for (const line of splitLines(text)) {
    if (!braces) units.push({ kind: /^\s*(\w+)/.exec(line.code)?.[1].toLowerCase() ?? '', key: '', lines: [] });
    units[units.length - 1].lines.push(line);
    braces = Math.max(0, braces + line.braces);
  }
  return units;
}

/** Two of the same, such as two new columns that have no name of their own yet, still get different keys. */
function separateKeys(items: { key: string }[]) {
  const used = new Set<string>();
  for (const item of items.filter(({ key }) => key)) {
    while (used.has(item.key)) item.key += ' again';
    used.add(item.key);
  }
}

/** Gives the lines of a table or an enum their keys. */
function keyLines(unit: DBMLUnit, rename = (name: string) => name) {
  let section = '';
  const keyOf = (code: string, isOpen: boolean) => {
    if (code.startsWith('}')) {
      const key = `${section}}`;
      section = '';
      return key;
    }
    const opened = /^(checks|indexes)\s*\{/i.exec(code)?.[1].toLowerCase();
    if (opened) {
      // `Indexes { id }` ends on its own line.
      section = isOpen ? `${opened} ` : '';
      return `${opened} {`;
    }
    if (section === 'checks ') return section + (code.match(VALUE_RE)?.[0] ?? code);
    if (section) {
      // A column can be in backticks too. An expression is not the index on the columns in it.
      const parts = indexPartsIn(code).map(part => part.replace(/^`(\w+)`$/, '$1')).map(part => (part.startsWith('`') ? part : rename(part.toLowerCase())));
      return section + parts.join(',') + (/[[,]\s*pk\b/i.test(code) ? ' pk' : '');
    }
    if (NOTE_RE.test(code)) return 'note:';
    const column = COLUMN_RE.exec(code)?.[0];
    return column === undefined ? code : `name ${rename(lastNameIn(column))}`;
  };

  for (const line of unit.lines) {
    if (line.code.trim()) line.key = line === unit.lines[0] ? '{' : keyOf(line.code.trim(), line.braces > 0);
  }
  separateKeys(unit.lines);
}

/** Splits DBML into units with keys. With `names`, the keys use the names on the canvas. */
export function readDBMLUnits(text: string, names?: DBMLNames): DBMLUnit[] {
  const units = splitUnits(text);
  const tableOf = (name: string) => (names ? names.tables.get(name) ?? '' : name);
  const columnOf = (table: string, column: string) => names?.columns.get(`${table} ${column}`) ?? column;

  // `users.id`, `U.id`, `core.users.id`, `users.(id, code)` or, inside its own table, `id`.
  const endsOf = (endpoint: string, table: string) => {
    const [path, list] = endpoint.split('(');
    const parts = namesIn(path);
    const columns = list === undefined ? parts.splice(-1) : namesIn(list);
    const owner = parts.length ? tableOf(parts[parts.length - 1]) : table;
    return columns.map(column => `${owner}.${columnOf(owner, column)}`);
  };
  const relationsIn = (code: string, table = '', column = '') =>
    [...code.replace(VALUE_RE, "''").matchAll(RELATION_RE)].flatMap(([, left, right]) => {
      const to = endsOf(right, table);
      return (left ? endsOf(left, table) : [`${table}.${column}`])
        .map((from, index) => `ref ${[from, to[index]].sort().join(' ')}`);
    });

  // An enum gets its name from the column that uses it, so that column identifies it, also after a rename. One that no
  // column uses yet is found by its name.
  const enumColumns = new Map<string, string>();
  for (const unit of units) {
    if (unit.kind === 'table') {
      const { name } = readTableHeader(unit);
      const table = tableOf(name);
      unit.key = `table ${table}`;
      keyLines(unit, column => columnOf(table, column));
      for (const line of unit.lines.filter(item => item.key)) {
        const column = line.key.replace(/^name /, '');
        line.relations = relationsIn(line.code, table, column);
        const [ownColumn, type] = namesIn(line.code);
        if (!enumColumns.has(type) || type === recommendedDBMLEnumName(name, ownColumn)) enumColumns.set(type, `${table} ${column}`);
      }
    } else if (unit.kind === 'ref') {
      unit.lines[0].relations = relationsIn(unit.lines.map(line => line.code).join('\n'));
      unit.key = unit.lines[0].relations[0] ?? 'ref';
    }
  }
  for (const unit of units.filter(item => item.kind === 'enum')) {
    const column = enumColumns.get(enumNameOf(unit));
    unit.key = column ? `enum ${column}` : names?.enums.get(enumNameOf(unit)) ?? '';
    keyLines(unit);
  }
  separateKeys(units);
  return units;
}

const isColumn = (line: DBMLLine) => line.key.startsWith('name ');

const tablesIn = (units: DBMLUnit[]) => units.filter(unit => unit.kind === 'table').map(unit => ({
  ...readTableHeader(unit),
  columns: unit.lines.filter(isColumn).map(line => line.key.slice('name '.length)),
  unit,
}));

interface TableNames { name: string; columns: string[] }

/** Pairs a table that is missing on the canvas with the new one it was renamed to: they share at least half of all their columns. */
function findRenamed<Own extends TableNames, Canvas extends TableNames>(own: Own[], canvas: Canvas[]) {
  const isIn = (tables: TableNames[], name: string) => tables.some(table => table.name === name);
  const missing = own.filter(table => !isIn(canvas, table.name));
  const added = canvas.filter(table => !isIn(own, table.name));
  const pairs = missing.flatMap(table => added.map(match => {
    const shared = match.columns.filter(column => table.columns.includes(column)).length;
    return { table, match, likeness: shared / (match.columns.length + table.columns.length - shared) };
  })).filter(pair => pair.likeness >= 0.5).sort((a, b) => b.likeness - a.likeness);

  // The closest pair goes first, and a table is in one pair only.
  const taken = new Set<TableNames>();
  return pairs.filter(({ table, match }) => {
    if (taken.has(table) || taken.has(match)) return false;
    taken.add(table).add(match);
    return true;
  });
}

/**
 * The canvas with its names spelled as in the text. The app reads `Users` as `users`, but DBML tells the two apart: a new
 * line for `users` would name a table that is not there. The columns of a renamed table keep their spelling too. A name
 * with other capitals was typed on the canvas and stays. The app reads an enum only under its own name for it, so the
 * generator picks that one.
 */
export function spellAsIn(text: string, nodes: Node<Entity>[]): Node<Entity>[] {
  const own = tablesIn(readDBMLUnits(text));
  const spellings = new Map<string, string>();
  for (const { name, path, unit } of own) {
    spellings.set(name, spelledNamesIn(path).at(-1) ?? '');
    for (const line of unit.lines.filter(isColumn)) {
      const [column] = spelledNamesIn(line.code);
      spellings.set(`${name}\n${column.toLowerCase()}`, column);
    }
  }
  const canvas = nodes.map(({ data }) => ({
    name: data.name.toLowerCase(),
    columns: data.columns.map(column => column.name.toLowerCase()),
  }));
  const oldNames = new Map(findRenamed(own, canvas).map(({ table, match }) => [match.name, table.name]));

  return nodes.map((node, index) => ({
    ...node,
    data: {
      ...node.data,
      name: spellings.get(node.data.name) ?? node.data.name,
      columns: node.data.columns.map(column => ({
        ...column,
        name: spellings.get(`${oldNames.get(canvas[index].name) ?? canvas[index].name}\n${column.name}`) ?? column.name,
        enum_name: undefined,
      })),
    },
  }));
}

/** The columns `other` lacks, by the shared column before them and how far they are behind it. */
function columnsMissingIn(other: string[], columns: string[]): Map<string, string> {
  const missing = new Map<string, string>();
  let shared = '';
  let distance = 0;
  for (const column of columns) {
    const isShared = other.includes(column);
    if (isShared) shared = column;
    distance = isShared ? 0 : distance + 1;
    if (!isShared) missing.set(`${shared} ${distance}`, column);
  }
  return missing;
}

/** Finds each table and column of the user's text on the canvas, also when it was renamed there. */
export function matchDBMLNames(own: DBMLUnit[], canvas: DBMLUnit[]): DBMLNames {
  const enums = new Map(canvas.filter(unit => unit.kind === 'enum').map(unit => [enumNameOf(unit), unit.key]));
  const names: DBMLNames = { tables: new Map(), columns: new Map(), schemas: new Map(), enums };
  const [ownTables, canvasTables] = [tablesIn(own), tablesIn(canvas)];
  const same = ownTables.flatMap(table => canvasTables.filter(match => match.name === table.name).map(match => ({ table, match })));

  const found = new Set<string>();
  for (const { table, match } of [...same, ...findRenamed(ownTables, canvasTables)]) {
    if (names.tables.has(table.name) || found.has(match.name)) continue;
    found.add(match.name);
    names.tables.set(table.name, match.name);
    if (table.alias) names.tables.set(table.alias, match.name);
    if (table.path.includes('.') && table.name === match.name) names.schemas.set(match.name, table.path);
    const newColumns = columnsMissingIn(table.columns, match.columns);
    for (const [place, column] of columnsMissingIn(match.columns, table.columns)) {
      if (newColumns.has(place)) names.columns.set(`${match.name} ${column}`, newColumns.get(place)!);
    }
  }
  return names;
}
