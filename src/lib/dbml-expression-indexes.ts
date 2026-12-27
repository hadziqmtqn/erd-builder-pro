import type { Node } from '@xyflow/react';
import type { Entity } from '@/types';
import {
  DBML_TOKEN_RE, indexPartsIn, readDBMLUnits, readTableHeader, type DBMLLine, type DBMLNames, type DBMLUnit,
} from './dbml-text-units';

// An index on the canvas has only columns, so a line such as (email, `lower(status)`) is in the user's text alone.

const isIndex = ({ key }: DBMLLine) => /^indexes (?![{}]$)/.test(key);
const isExpression = (part: string) => part.startsWith('`');
const hasExpression = ({ code }: DBMLLine) => indexPartsIn(code).some(isExpression);

/** The index lines of a table, also the one in `Indexes { … }` on one line. */
function indexLinesIn(unit: DBMLUnit): DBMLLine[] {
  return unit.lines.flatMap(line => {
    if (line.key !== 'indexes {' || line.braces) return isIndex(line) ? [line] : [];
    const code = line.code.slice(line.code.indexOf('{') + 1, line.code.lastIndexOf('}')).trim();
    return readDBMLUnits(`Table t {\nIndexes {\n${code}\n}\n}`)[0].lines.filter(isIndex);
  });
}

/** The line with the new names of its columns, or null when it names a column that is gone. */
function renameColumns(code: string, columnOf: (name: string) => string | undefined): string | null {
  let isInSettings = false;
  let isGone = false;
  const renamed = code.replace(DBML_TOKEN_RE, token => {
    isInSettings ||= token === '[';
    if (isInSettings || isExpression(token)) return token;
    return token.replace(/"[^"\n]*"|\w+/g, name => {
      const next = columnOf(name);
      isGone ||= next === undefined;
      return next ?? name;
    });
  });
  return isGone ? null : renamed;
}

const lineOf = (code: string, key: string, braces = 0): DBMLLine => ({ raw: code, code, comments: [], braces, key, relations: [] });

function addIndex(unit: DBMLUnit, code: string, key: string) {
  const line = lineOf(`    ${code}`, key);
  const end = unit.lines.findIndex(item => item.key === 'indexes }');
  if (end >= 0) unit.lines.splice(end, 0, line);
  else unit.lines.splice(-1, 0, lineOf('  Indexes {', 'indexes {', 1), line, lineOf('  }', 'indexes }', -1));
}

/**
 * Adds the index lines with an expression to what the app reads in the user's table (`before`) and to the same table on
 * the canvas, so whatever writes that table keeps them. A line goes only with a column it names outside its expressions.
 */
export function carryExpressionIndexes(unit: DBMLUnit, names: DBMLNames, before?: DBMLUnit, after?: DBMLUnit, canvas?: DBMLUnit) {
  if (!before || !after || !canvas) return;
  const table = unit.key.slice('table '.length);
  for (const { key, code } of indexLinesIn(unit).filter(hasExpression)) {
    // A column in backticks is no expression: the app reads that index.
    if ([before, canvas].some(schema => schema.lines.some(line => line.key === key))) continue;
    addIndex(before, code.trim(), key);
    const renamed = renameColumns(code.trim(), name => {
      const old = name.replace(/"/g, '').toLowerCase();
      const next = names.columns.get(`${table} ${old}`);
      const column = canvas.lines.find(line => line.key === `name ${next ?? old}`);
      return column && (next ? /^\s*("[^"\n]*"|\w+)/.exec(column.code)![1] : name);
    });
    if (renamed !== null) for (const schema of [after, canvas]) addIndex(schema, renamed, key);
  }
}

/** The name the app gives the index on this line. */
function indexNameIn(code: string): string {
  const tokens = [...code.matchAll(DBML_TOKEN_RE)].map(([token]) => token);
  const name = tokens.find((token, at) => /^['"]/.test(token) && /\bname\s*:\s*$/i.test(tokens[at - 1] ?? ''));
  if (name) return name.slice(1, -1);
  const isUnique = tokens.slice(tokens.indexOf('[')).some(token => /^[^'"`]*\bunique\b/i.test(token));
  return `${isUnique ? 'unique' : 'index'}:${indexPartsIn(code).map(part => part.replace(/`/g, '')).join(',')}`;
}

// A backtick in an Indexes block. Reading a large text takes much longer, and few texts have such an index.
const MAY_HAVE_EXPRESSION_RE = /\bindexes\b(?:(?!\n\s*\})[\s\S])*?`/i;

/**
 * Before BUG-173 the app read an index with an expression as an index on its other columns, and saved that one with the
 * ERD. While the text still has the line, the ERD opens without it: the user did not make it. One that the text has on
 * these columns too, under the same name, is the user's own and stays.
 */
export function withoutNarrowedIndexes(nodes: Node<Entity>[], text: string): Node<Entity>[] {
  if (!MAY_HAVE_EXPRESSION_RE.test(text)) return nodes;
  const signatureOf = (...parts: (string | undefined)[]) => parts.join('\n').toLowerCase();
  const [narrowed, own] = [new Set<string>(), new Set<string>()];
  for (const unit of readDBMLUnits(text).filter(({ kind }) => kind === 'table')) {
    for (const line of indexLinesIn(unit)) {
      const columns = indexPartsIn(line.code).filter(part => !isExpression(part));
      (hasExpression(line) ? narrowed : own).add(signatureOf(readTableHeader(unit).name, indexNameIn(line.code), ...columns));
    }
  }
  if (!narrowed.size) return nodes;

  return nodes.map(node => {
    const { name, columns, indexes } = node.data;
    const nameOf = (id: string) => columns.find(column => String(column.id) === String(id))?.name;
    const kept = indexes?.filter(index => {
      const signature = signatureOf(name, index.name, ...(index.column_ids ?? []).map(nameOf));
      return own.has(signature) || !narrowed.has(signature);
    });
    return kept?.length === indexes?.length ? node : { ...node, data: { ...node.data, indexes: kept } };
  });
}
