import { applyBlueprint } from './laravel-blueprint.js';
import { tablesToDBML } from './laravel-dbml.js';
import { argument, branchesOf, findInCode, readCalls, readClosure, readItems, readMethods, readText, withoutComments, writeOut, type Closure, type Range } from './laravel-php.js';
import { cloneTables, dropColumns, leaveOutUnknown, renameTable, type Reading, type Tables } from './laravel-tables.js';

export interface LaravelMigrationFile {
  path: string;
  content: string;
}

type Operation = Range & { name: string; written: string; names: (string | null)[]; closure: Closure | null };

/** The facade, or a schema builder in a variable, a property or from a call, such as `$this->schema` or `Capsule::schema()`. */
const BUILDER = /\bSchema(?=::)|\b\w*schema\w*(?:\(\))?(?=\s*->)/i;
const OPERATION = /^(?:create|table|whentable\w+|drop|dropifexists|rename|dropcolumns)$/;

/** The calls of the schema builder that change the schema, in the order they run. */
function findOperations(code: string): Operation[] {
  const operations: Operation[] = [];
  let done = 0;
  for (const { 0: builder, index } of findInCode(code, BUILDER)) {
    if (index < done) continue;
    const { calls, end } = readCalls(code, index + builder.length);
    const call = calls.find(({ name }) => OPERATION.test(name));
    if (!call) continue;
    done = end;
    const closure = call.args.map(readClosure).find(Boolean) ?? null;
    // A block in this block runs first, and its columns are not columns of this table.
    const inner = closure ? findOperations(closure.code) : [];
    const table = argument(call, 0, 'table', 'from');
    const others = call.name === 'rename' ? [argument(call, 1, 'to')] : call.name === 'dropcolumns' ? readItems(argument(call, 1, 'columns')) : [];
    operations.push(...inner, {
      start: index,
      end,
      name: call.name,
      written: `Schema::${call.written}(${call.args.filter(arg => !readClosure(arg)).join(', ').replace(/\s+/g, ' ')})`,
      names: [table, ...others].map(readText),
      closure: closure && { ...closure, code: withoutRanges(closure.code, inner) },
    });
  }
  return operations;
}

function withoutRanges(code: string, ranges: Range[]): string {
  return [...ranges].sort((a, b) => b.start - a.start).reduce((rest, { start, end }) => rest.slice(0, start) + rest.slice(end), code);
}

function applyOperation(reading: Reading, { name, written, names, closure }: Operation) {
  const { tables, warn } = reading;
  const [tableName, ...others] = names as string[];
  const key = tableName.toLowerCase();
  const table = tables.get(key);
  switch (name) {
    case 'drop': case 'dropifexists': tables.delete(key); return;
    case 'rename': if (table) renameTable(tables, table, others[0]); return;
    case 'dropcolumns': if (table) dropColumns(table, others); return;
  }
  if (!closure) warn(`skipped ${written} because its closure is not in up()`);
  else if (table) {
    // A migration only gets past creating a table that is there already with a check, such as Schema::hasTable().
    if (name !== 'create') applyBlueprint(reading, table, closure);
  } else if (name === 'create') {
    const created = { name: tableName, columns: [], relations: [], indexes: [] };
    tables.set(key, created);
    applyBlueprint(reading, created, closure);
  } else warn(`${written} has no parsed create migration`);
}

/** Makes the changes in the code on the tables. Gives the calls it had to skip because of a name in them. */
function applyChanges(reading: Reading, code: string): string[] {
  const skipped: string[] = [];
  for (const operation of findOperations(code)) {
    if (operation.names.includes(null)) skipped.push(operation.written);
    else applyOperation(reading, operation);
  }
  return skipped;
}

/**
 * The code with one branch of each `if` with an `else`, and of each `match`: the last one that changes the tables. Running the
 * code takes only one, and the branches for two databases together give a schema that neither of them has.
 */
function withOneBranch({ tables, warn }: Reading, code: string): string {
  const groups = branchesOf(code);
  const names = groups.length ? findOperations(code).flatMap(operation => operation.names.map(name => name?.toLowerCase())) : [];
  if (!names.length) return code;
  const changed: Tables = new Map([...tables].filter(([key]) => names.includes(key)));
  const left: Range[] = [];
  let isSame = true;
  for (const branches of groups) {
    if (left.some(({ start, end }) => start <= branches[0].start && branches[0].start < end)) continue;
    const read = (without: Range[]) => {
      const copy = cloneTables(changed);
      applyChanges({ tables: copy, warn: () => {}, leaveOut: () => {} }, withoutRanges(code, [...left, ...without]));
      return JSON.stringify([...copy]);
    };
    const unchanged = read(branches);
    const changes = branches.map(branch => ({ branch, result: read(branches.filter(other => other !== branch)) })).filter(({ result }) => result !== unchanged);
    const last = changes.pop();
    isSame &&= changes.every(({ result }) => result === last?.result);
    left.push(...changes.map(({ branch }) => branch));
  }
  if (!isSame) warn('only the last branch of an if or match was read, and another one gives a different schema');
  return withoutRanges(code, left);
}

function list(items: string[]): string {
  const names = [...new Set(items)];
  return names.length > 5 ? `${names.slice(0, 5).join(', ')}, and ${names.length - 5} more` : names.join(', ');
}

/** Reads the changes of one migration into the tables, and gives its warnings. */
function readMigration(tables: Tables, code: string): string[] {
  const warnings: string[] = [];
  const values: string[] = [];
  const reading: Reading = { tables, warn: message => warnings.push(message), leaveOut: value => values.push(value) };
  const skipped = applyChanges(reading, withOneBranch(reading, code));
  if (skipped.length) warnings.push(`skipped ${list(skipped)} because the name is not plain text`);
  if (values.length) warnings.push(`left out because it is not plain text: ${list(values)}`);
  return warnings;
}

export function laravelMigrationsToDBML(files: LaravelMigrationFile[]) {
  const tables: Tables = new Map();
  const warnings: string[] = [];
  // As Laravel sorts them: with localeCompare(), create_teams_slug comes before create_teams.
  for (const { path, content } of [...files].sort((a, b) => a.path < b.path ? -1 : 1)) {
    const methods = readMethods(withoutComments(content));
    if (!methods.has('up')) { warnings.push(`${path}: up() method was not found`); continue; }
    warnings.push(...readMigration(tables, writeOut(methods, 'up')).map(message => `${path}: ${message}`));
  }
  warnings.push(...leaveOutUnknown(tables));
  const written = tablesToDBML([...tables.values()]);
  return { dbml: written.dbml, warnings: [...new Set([...warnings, ...written.warnings])] };
}
