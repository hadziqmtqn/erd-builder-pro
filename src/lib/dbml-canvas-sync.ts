import type { Edge, Node } from '@xyflow/react';
import type { Entity } from '@/types';
import { dbmlToERD, erdToDBML } from './dbml-converter';
import { isDbmlCoreLoaded } from './dbml-core';
import { carryExpressionIndexes } from './dbml-expression-indexes';
import {
  bodyStart, DBML_COMMENT_RE, DBML_PATH, lastNameIn, matchDBMLNames, readDBMLUnits, readTableHeader, renameTableHeader, spellAsIn,
  textOf, type DBMLLine, type DBMLNames, type DBMLUnit,
} from './dbml-text-units';

type Units = Map<string, DBMLUnit>;

interface Merge {
  units: DBMLUnit[];
  names: DBMLNames;
  /** The canvas as the generator writes it. */
  canvas: Units;
  /** What the app reads in the user's text. A table that is missing here is written again as a whole. */
  before: Units;
  /** What the app reads in `canvas`. */
  after: Units;
  /** Relations the app reads as something else, such as `<>`, which it reads as a table with two relations. They stay. */
  unread: Set<string>;
}

/** What the app reads in the text, as the generator writes it, or null when it cannot read the text. */
function readSchema(text: string): string | null {
  try {
    const { nodes, edges } = dbmlToERD(text);
    return erdToDBML(spellAsIn(text, nodes), edges);
  } catch {
    return null;
  }
}

/** Sorts the lines in the Checks and in the Indexes of a table. Every other line keeps its place. */
function sortDetails(lines: DBMLLine[], compare: (a: DBMLLine, b: DBMLLine) => number): DBMLLine[] {
  const isDetail = ({ key }: DBMLLine) => /^(?:checks|indexes) (?![{}]$)/.test(key);
  const sectionOf = ({ key }: DBMLLine) => key.split(' ')[0];
  const details = lines.filter(isDetail).sort(compare).sort((a, b) => sectionOf(a).localeCompare(sectionOf(b)));
  return lines.map(line => (isDetail(line) ? details.shift()! : line));
}

/** The units of a schema by key. The server returns tables, relations, checks and indexes in any order, so it does not count. */
function unitsByKey(schema: string, names?: DBMLNames): Units {
  const units = readDBMLUnits(schema, names).filter(unit => unit.key);
  return new Map(units.map(unit => [unit.key, { ...unit, lines: sortDetails(unit.lines, (a, b) => a.raw.localeCompare(b.raw)) }]));
}

const isSameUnit = (unit?: DBMLUnit, other?: DBMLUnit) => !!unit && !!other && textOf(unit) === textOf(other);

function isSameSchema(schema: string | null, other: string | null): boolean {
  if (schema === null || other === null) return false;
  const [units, others] = [unitsByKey(schema), unitsByKey(other)];
  return units.size === others.size && [...units].every(([key, unit]) => isSameUnit(unit, others.get(key)));
}

const MEMBER_RE = new RegExp(`(${DBML_COMMENT_RE.source})|${DBML_PATH}`, 'g');

/** Renames the members of a TableGroup. A member that gets no name goes, because DBML refuses a table that does not exist. */
function updateTableGroup(unit: DBMLUnit, rename: (path: string) => string): string {
  return unit.lines.flatMap(({ raw }, index) => {
    const start = index ? 0 : bodyStart(raw);
    const members = raw.slice(start);
    const updated = members.replace(MEMBER_RE, (path, comment) => comment ?? rename(path));
    const isEmptied = !start && updated !== members && !updated.replace(DBML_COMMENT_RE, '').trim();
    return isEmptied ? [] : [raw.slice(0, start) + updated];
  }).join('\n');
}

/** A line that is written again, with its comments. DBML allows one behind a column, and the app reads no check with one. */
function withComments(raw: string, comments: string[]): string[] {
  const isCheck = /^\s*`/.test(raw);
  const isAbove = (comment: string) => isCheck || comment.startsWith('/*');
  const above = comments.filter(isAbove);
  const behind = comments.filter(comment => !isAbove(comment));
  if (!behind.length && !isCheck) behind.push(...above.splice(-1));
  const indent = /^\s*/.exec(raw)![0];
  return [...above.map(comment => indent + comment), [raw, ...behind].join(' ')];
}

/** Writes the canvas into the user's text. A line stays as the user wrote it while `before` and `after` agree on it. */
function mergeTexts({ units, names, canvas, before, after, unread }: Merge): string {
  const isSame = (key: string) => isSameUnit(before.get(key), after.get(key));
  const isSameRelation = (key: string) => unread.has(key) || isSame(key);
  const written = new Set<string>();
  // Relations from lines that are written again: the generator writes each relation as its own Ref.
  const movedOut = new Set<string>();

  const writeRelation = (key: string) => {
    written.add(key);
    return textOf(canvas.get(key)!).replace(/([:>] )("[^"\n]+"|\w+)(?=\.)/g, (match, sign: string, name: string) => {
      const path = names.schemas.get(lastNameIn(name));
      return path && before.has(`table ${lastNameIn(name)}`) ? sign + path : match;
    });
  };

  const writeBlock = (unit: DBMLUnit, next: DBMLUnit): string => {
    written.add(unit.key);
    // `Indexes { id }` on one line holds the whole block, so any change in it is a change of that line. So does `Checks`.
    const oneLiners = unit.lines.filter(line => /^(?:checks|indexes) \{$/.test(line.key) && !line.braces).map(line => line.key.slice(0, -1));
    const partOf = (key: string) => oneLiners.find(section => key.startsWith(section)) ?? key;
    const readLine = (schema: Units, key: string) =>
      schema.get(unit.key)?.lines.filter(line => partOf(line.key) === partOf(key)).map(line => line.raw).join('\n') || undefined;
    const isSameLine = (key: string) => readLine(before, key) !== undefined && readLine(before, key) === readLine(after, key);
    // A table that is written again as a whole has no alias or settings, and there the app refuses a comment over several lines.
    const fitted = (comment: string) => (before.has(unit.key) ? comment : comment.replace(/\s*\n\s*/g, ' '));

    // Comments, blank lines and lines the app does not read stay above the line that follows them.
    const own = new Map<string, { above: string[]; line: DBMLLine }>();
    let above: string[] = [];
    for (const line of unit.lines) {
      const isUnread = before.has(unit.key) && !/^(?:name |[{}]$)/.test(line.key) && readLine(before, line.key) === undefined;
      if (line.key && next.lines.some(item => item.key === line.key)) {
        own.set(line.key, { above, line });
        above = [];
      } else if (!line.key || (isUnread && !line.key.endsWith(' again'))) above.push(fitted(line.raw));
    }
    // What the user wrote in another way needs no line, such as `(a, b) [pk]` next to two `[pk]` columns.
    const needsLine = ({ key }: DBMLLine): boolean => {
      const section = /^(?:checks|indexes) (?=[{}]$)/.exec(key)?.[0];
      return own.has(key) || (section
        ? next.lines.some(line => line.key.startsWith(section) && !/[{}]$/.test(line.key) && needsLine(line))
        : !isSameLine(key));
    };
    const placeOf = (key: string) => (own.has(key) ? [...own.keys()].indexOf(key) : own.size);
    // Below the columns the user's order stays, and new blocks follow. New checks go first, as in the text the app writes.
    const placeOfBlock = ({ key }: DBMLLine): number => {
      const block = /^(?:checks |indexes |note:)/.exec(key)?.[0];
      if (!block) return key === '}' ? own.size + 1 : -1;
      const first = block === 'note:' ? block : `${block}{`;
      return first === 'checks {' && !own.has(first) ? 0 : placeOf(first);
    };
    const indent = /^[ \t]*/.exec(unit.lines.slice(1).find(line => line.key && line.key !== '}')?.raw ?? '  ')![0];

    const lines = sortDetails(next.lines.filter(needsLine), (a, b) => placeOf(a.key) - placeOf(b.key))
      .sort((a, b) => placeOfBlock(a) - placeOfBlock(b));
    return lines.flatMap(line => {
      const mine = own.get(line.key);
      if (mine && isSameLine(line.key) && mine.line.relations.every(isSameRelation)) return [...mine.above, mine.line.raw];
      if (mine && line.key === '{' && unit.kind === 'table' && before.has(unit.key)) {
        return [renameTableHeader(mine.line.raw, readTableHeader(next).path)];
      }
      mine?.line.relations.forEach(key => movedOut.add(key));
      const raw = line.raw.replace(/^(?: {2})+/, spaces => indent.repeat(spaces.length / 2));
      return [...(mine?.above ?? []), ...withComments(raw, (mine?.line.comments ?? []).map(fitted))];
    }).join('\n');
  };

  /** The text for one unit of the user's text, or null when the canvas no longer has it. */
  const writeUnit = (unit: DBMLUnit): string | null => {
    const raw = textOf(unit);
    const relations = unit.lines.flatMap(line => line.relations);
    if (unit.kind === 'tablegroup') {
      return updateTableGroup(unit, path => {
        const table = names.tables.get(lastNameIn(path));
        if (!table) return '';
        const isRenamed = names.tables.get(table) !== table;
        return before.has(`table ${table}`) && !isRenamed ? path : readTableHeader(canvas.get(`table ${table}`)!).path;
      });
    }
    if (!unit.key) {
      // In text the app cannot read, other statements may be what breaks it.
      const isKnown = /^(?:enum|project)$/.test(unit.kind) || !unit.lines[0].code.trim();
      return before.size || isKnown ? raw : null;
    }
    if (unit.kind === 'ref') {
      if (before.size && relations.every(isSameRelation)) return raw;
      const lines = relations.filter(key => canvas.has(key) && !written.has(key)).map(writeRelation);
      const comments = unit.lines.flatMap(line => line.comments);
      if (lines.length) return [...withComments(lines[0], comments), ...lines.slice(1)].join('\n');
      // A comment goes with a deleted relation, but not with a `<>` that is written as a table now.
      return comments.length && !relations.some(key => before.has(key)) ? comments.join('\n') : null;
    }
    if (isSame(unit.key) && relations.every(isSameRelation)) return raw;
    const next = canvas.get(unit.key);
    return next ? writeBlock(unit, next) : null;
  };

  const pieces: { kind: string; text: string }[] = [];
  const isBlank = (piece?: { text: string }) => !piece?.text.trim();
  let isAfterRemoved = false;
  for (const unit of units) {
    const next = writeUnit(unit);
    if (next === null) {
      isAfterRemoved = true;
      continue;
    }
    // A removed block takes one of the blank lines around it along.
    if (isAfterRemoved && !next.trim() && isBlank(pieces.at(-1))) continue;
    isAfterRemoved = false;
    pieces.push({ kind: unit.kind, text: next });
  }
  for (const kind of ['table', 'enum', 'ref']) {
    const added = [...canvas.values()]
      .filter(unit => unit.kind === kind && !written.has(unit.key) && (!isSame(unit.key) || movedOut.has(unit.key)))
      .map(unit => (kind === 'ref' ? writeRelation(unit.key) : textOf(unit)));
    if (!added.length) continue;
    const at = pieces.map(piece => piece.kind).lastIndexOf(kind) + 1 || pieces.length;
    const gapTo = (piece?: { kind: string; text: string }) =>
      isBlank(piece) || (kind === 'ref' && piece?.kind === 'ref') ? [] : [{ kind: '', text: '' }];
    const block = { kind, text: added.join(kind === 'ref' ? '\n' : '\n\n') };
    pieces.splice(at, 0, ...gapTo(pieces[at - 1]), block, ...gapTo(pieces[at]));
  }
  return pieces.map(piece => piece.text).join('\n');
}

/**
 * Writes the canvas into the text with as few changes as possible: only the changed lines, or else the changed tables as a
 * whole with their relations, or else every line, or else the changed tables without their comments. The app has to read
 * `wanted` in the result, if DBML can describe it.
 */
function writeChanges(text: string, schema: string | null, generated: string, wanted: string | null, canvasSchema: string): string {
  // The schema also has tables the text does not name: the ones behind `<>`.
  const inText = readDBMLUnits(text);
  const unnamed = readDBMLUnits(schema ?? '').filter(({ key }) => !inText.some(unit => unit.key === key));
  const names = matchDBMLNames([...inText, ...unnamed], readDBMLUnits(generated));
  const before = unitsByKey(schema ?? '', names);
  const after = unitsByKey(canvasSchema);
  const canvas = unitsByKey(generated);
  const units = readDBMLUnits(text, names);
  // In a table with an alias or settings the app reads an enum as text. That enum is not on the canvas, and it stays.
  for (const unit of units) {
    if (unit.kind === 'enum' && !before.has(unit.key) && !canvas.has(unit.key)) unit.key = '';
  }

  for (const unit of units.filter(item => item.kind === 'table')) {
    carryExpressionIndexes(unit, names, before.get(unit.key), after.get(unit.key), canvas.get(unit.key));
  }

  // The app reads `<>` as a table with two relations, which the text does not name.
  const own = new Set(units.flatMap(unit => [unit.key, ...unit.lines.flatMap(line => line.relations)]));
  const named = new Map([...before].filter(([key, unit]) => unit.kind === 'enum' || own.has(key)));
  const unread = new Set([...own].filter(key => key.startsWith('ref ') && !before.has(key)));

  const changed = [...before.values()].filter(unit => unit.kind === 'table' && !isSameUnit(unit, after.get(unit.key))).map(unit => unit.key);
  const isChanged = (key: string) => changed.some(table => key === table || key.includes(` ${table.slice('table '.length)}.`));
  const unchangedIn = (known: Units) => new Map([...known].filter(([key]) => !isChanged(key)));

  // Each step writes more again: the changed lines, then `<>` as the table it stands for, and the same two with the changed
  // tables as a whole and their relations. Then every line. When the app still reads something else, the changed tables
  // lose their comments, and the other tables keep theirs.
  const none = new Set<string>();
  const uncommented = units.map(unit => (changed.includes(unit.key) && canvas.get(unit.key)) || unit);
  const steps: Pick<Merge, 'units' | 'before' | 'unread'>[] = [
    { units, before, unread },
    { units, before: named, unread: none },
    { units, before: unchangedIn(before), unread },
    { units, before: unchangedIn(named), unread: none },
    { units, before: new Map(), unread: none },
    { units: uncommented, before: unchangedIn(before), unread },
    { units: uncommented, before: unchangedIn(named), unread: none },
  ];
  for (const step of schema === null ? steps.slice(4, 5) : steps) {
    const merged = mergeTexts({ names, canvas, after, ...step });
    if (wanted === null || isSameSchema(readSchema(merged), wanted)) return merged;
  }
  return generated;
}

/** A text, and what the app reads in it. */
interface KnownText {
  text: string;
  schema: string;
}

/** The last text written for a canvas DBML cannot describe, such as while two new columns still have the same name. */
let unreadable: KnownText = { text: '', schema: '' };

/** The last texts replaced here, newest first, for Undo. `by` is the text that came after it. */
let replaced: (KnownText & { by: string; signature: string })[] = [];
const MAX_REPLACED = 100;

/** Finds a schema however the user spelled its names. */
const signatureOf = (schema: string) =>
  [...unitsByKey(schema).values()].map(unit => textOf(unit).toLowerCase()).sort().join('\n');

/** The text from before an undone change: it led to `text`, and it describes the canvas again. */
function findUndone(text: string, signature: string, nodes: Node<Entity>[], edges: Edge[]): KnownText | undefined {
  let by = text;
  for (const item of replaced) {
    if (item.by !== by) continue;
    by = item.text;
    if (item.signature !== signature) continue;
    const generated = erdToDBML(spellAsIn(item.text, nodes), edges);
    if (isSameSchema(item.schema, generated) || isSameSchema(item.schema, readSchema(generated))) return item;
  }
  return undefined;
}

/** Whether the canvas has a table that this text names, as after Undo of deleting its last table. */
export function hasTableOf(text: string, nodes: Node<Entity>[]): boolean {
  const keys = new Set(readDBMLUnits(text).map(unit => unit.key));
  return nodes.some(node => keys.has(`table ${node.data.name.toLowerCase()}`));
}

function updateText(text: string, nodes: Node<Entity>[], edges: Edge[]): string {
  const generated = erdToDBML(spellAsIn(text, nodes), edges);
  if (!text.trim()) return generated;
  // Without the parser nothing tells what changed. The next save does.
  if (!isDbmlCoreLoaded()) return text;

  const isUnreadable = text === unreadable.text;
  const schema = isUnreadable ? unreadable.schema : readSchema(text);
  if (isSameSchema(schema, generated)) return text;
  const wanted = readSchema(generated);
  if (isSameSchema(schema, wanted)) return text;

  const undone = findUndone(text, signatureOf(wanted ?? generated), nodes, edges);
  const next = undone?.text
    ?? writeChanges(text, schema, generated, wanted, isUnreadable ? generated : wanted ?? generated);
  if (wanted === null) unreadable = undone ?? { text: next, schema: generated };
  if (schema !== null) replaced = [{ text, schema, signature: signatureOf(schema), by: next }, ...replaced].slice(0, MAX_REPLACED);
  return next;
}

/**
 * The DBML text for a changed canvas, with what the user wrote by hand. Text that still describes the canvas is
 * returned as it is. In other text only the changed parts are written again: comments and the blocks the canvas does
 * not hold, such as TableGroup, stay. Undo brings back the text from before the change.
 *
 * It never throws, because the canvas is saved together with its text. When the text cannot be updated, it is generated
 * from the canvas: the old text would take the change back the next time it is applied. It stays only when that fails too.
 */
export function syncDBMLWithCanvas(text: string, nodes: Node<Entity>[], edges: Edge[]): string {
  const writers = [() => updateText(text, nodes, edges), () => erdToDBML(spellAsIn('', nodes), edges)];
  for (const write of writers) {
    try {
      return write();
    } catch (error) {
      console.error('Error writing the canvas as DBML:', error);
    }
  }
  return text;
}
