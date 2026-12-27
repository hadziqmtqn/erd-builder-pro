import { applyColumn, columnForModel, modelOf } from './laravel-columns.js';
import { tableOfColumn, tableOfModel } from './laravel-names.js';
import { argument, chainsOf, DynamicName, functionsWith, isList, readClosure, readName, readNames, readText, type Call, type Closure } from './laravel-php.js';
import {
  addColumn, addIndex, dropColumns, dropForeign, dropIndex, findColumn, keyName, renameColumn, renameIndex, renameTable,
  type Reading, type Table,
} from './laravel-tables.js';

const TIMESTAMPS = ['created_at', 'updated_at'];
const MORPHS = /^(nullable)?(?:numeric|(uuid|ulid))?morphs$/;
/** Calls that change nothing in the diagram. */
const SILENT = /^(?:get\w+|engine|innodb|charset|collation|temporary|dropfulltext|dropspatialindex|dropvectorindex)$/;

const RULES: Record<string, string> = { cascade: 'cascade', restrict: 'restrict', null: 'set null', noaction: 'no action' };

/** What the last call for an event does: onDelete('cascade') and cascadeOnDelete() are the same. */
function readRule(reading: Reading, table: Table, column: string, chain: Call[], event: 'delete' | 'update'): string | undefined {
  const call = chain.filter(({ name }) => name.endsWith(`on${event}`)).pop();
  if (!call) return undefined;
  const written = readText(argument(call, 0, 'value')) ?? '';
  const rule = RULES[call.name.slice(0, -`on${event}`.length)] ?? written.trim().toLowerCase();
  if (/^(?:cascade|restrict|set null|no action|set default)$/.test(rule)) return rule;
  reading.leaveOut(`${event} rule of ${table.name}.${column}`);
}

/** Adds the foreign key that the calls behind a column or behind foreign() describe, if they do. */
function addRelation(reading: Reading, table: Table, chain: Call[], column: string) {
  const [first] = chain;
  const find = (name: string) => chain.find(call => call.name === name);
  const given = (call: Call | undefined, place: number, ...names: string[]) => call ? argument(call, place, ...names).replace(/^null$/i, '') : '';
  const constrained = find('constrained');
  const references = find('references');
  const on = find('on');
  if (!constrained && !(references && on)) return;

  const key = constrained ? given(constrained, 1, 'column') : given(references, 0, 'columns', 'column');
  const targetColumn = constrained && !key ? 'id' : readNames(key)[0];
  const target = constrained ? given(constrained, 0, 'table') : given(on, 0, 'table');
  const guess = () => first.name.endsWith('for') ? tableOfModel(modelOf(first)) : tableOfColumn(column, targetColumn);
  const targetTable = constrained && !target ? guess() : readName(target);
  const name = given(constrained, 2, 'indexName') || given(references, 1, 'indexName') || (first.name === 'foreign' ? given(first, 1, 'name') : '');

  table.relations = table.relations.filter(relation => relation.column !== column);
  table.relations.push({
    key: keyName(table.name, [column], 'foreign', readText(name) ?? ''),
    column,
    targetTable,
    targetColumn,
    onDelete: readRule(reading, table, column, chain, 'delete'),
    onUpdate: readRule(reading, table, column, chain, 'update'),
  });
}

function addPrimaryKey(reading: Reading, table: Table, names: string[]) {
  const unknown = names.find(name => !findColumn(table, name));
  if (unknown) reading.warn(`primary key (${names.join(', ')}) of ${table.name} was left out because of the unknown column "${unknown}"`);
  else for (const column of table.columns) if (names.includes(column.name)) column.primary = true;
}

/** Drops an index or foreign key by its name, or by the columns of its conventional name. */
function dropKey(table: Table, index: string, type: 'index' | 'unique' | 'foreign') {
  const names = readNames(index);
  const key = keyName(table.name, names, type, isList(index) ? '' : names[0]);
  if (type === 'foreign') dropForeign(table, key);
  else dropIndex(table, key);
}

function applyCall(reading: Reading, table: Table, chain: Call[]) {
  const { tables, warn } = reading;
  const [first] = chain;
  const { name } = first;
  const text = (place: number, ...names: string[]) => readName(argument(first, place, ...names));
  const morphs = MORPHS.exec(name);

  if (SILENT.test(name)) return;
  if (morphs) {
    const [, nullable, key] = morphs;
    const [type, id] = ['type', 'id'].map(part => `${text(0, 'name')}_${part}`);
    // ponytail: morphs() follows Laravel's default numeric key; the UUID and ULID calls are exact.
    addColumn(table, { name: type, type: 'VARCHAR', nullable: Boolean(nullable) });
    addColumn(table, { name: id, type: key?.toUpperCase() ?? 'BIGINT', nullable: Boolean(nullable) });
    return addIndex(table, [type, id], 'index', readText(argument(first, 1, 'indexName')) ?? '');
  }
  switch (name) {
    case 'after': {
      const closure = readClosure(argument(first, 1, 'callback'));
      return closure ? applyBlueprint(reading, table, closure) : undefined;
    }
    case 'timestamps': case 'timestampstz': case 'nullabletimestamps': case 'nullabletimestampstz': case 'datetimes':
      return TIMESTAMPS.forEach(column => addColumn(table, { name: column, type: 'TIMESTAMP', nullable: true }));
    case 'unique': case 'index': return addIndex(table, readNames(argument(first, 0, 'columns')), name, readText(argument(first, 1, 'name')) ?? '');
    case 'primary': return addPrimaryKey(reading, table, readNames(argument(first, 0, 'columns')));
    case 'foreign': {
      const columns = readNames(argument(first, 0, 'columns'));
      return columns.length === 1 ? addRelation(reading, table, chain, columns[0]) : warn('composite foreign key requires manual review');
    }
    case 'rename': return renameTable(tables, table, text(0, 'to'));
    case 'renamecolumn': return renameColumn(tables, table, text(0, 'from'), text(1, 'to'));
    case 'renameindex': return renameIndex(table, text(0, 'from'), text(1, 'to'));
    case 'dropcolumn': return dropColumns(table, first.args.flatMap((_arg, place) => readNames(argument(first, place, 'columns'))));
    case 'dropconstrainedforeignid': return dropColumns(table, [text(0, 'column')]);
    case 'dropforeignidfor': case 'dropconstrainedforeignidfor': return dropColumns(table, [columnForModel(first)]);
    case 'dropmorphs': return dropColumns(table, ['type', 'id'].map(part => `${text(0, 'name')}_${part}`));
    case 'droptimestamps': case 'droptimestampstz': return dropColumns(table, TIMESTAMPS);
    case 'dropsoftdeletes': case 'dropsoftdeletestz': return dropColumns(table, [first.args.length ? text(0, 'column') : 'deleted_at']);
    case 'dropremembertoken': return dropColumns(table, ['remember_token']);
    case 'dropprimary': return table.columns.forEach(column => { column.primary = false; });
    case 'dropindex': return dropKey(table, argument(first, 0, 'index'), 'index');
    case 'dropunique': return dropKey(table, argument(first, 0, 'index'), 'unique');
    case 'dropforeign': return dropKey(table, argument(first, 0, 'index'), 'foreign');
    default: {
      const column = applyColumn(reading, table, chain);
      if (!column) warn(`unsupported $table->${name}()`);
      else if (name.startsWith('foreign')) addRelation(reading, table, chain, column.name);
    }
  }
}

/** Applies the closure of Schema::create() or Schema::table() to a table. */
export function applyBlueprint(reading: Reading, table: Table, { variable, code }: Closure) {
  if (!variable) return;
  const chains = chainsOf(code, variable);
  // A primary key can be written above its columns.
  const isPrimary = ([first]: Call[]) => first.name === 'primary';
  for (const chain of [...chains.filter(item => !isPrimary(item)), ...chains.filter(isPrimary)]) {
    try {
      applyCall(reading, table, chain);
    } catch (error) {
      if (!(error instanceof DynamicName)) throw error;
      reading.warn(`dynamic name in $table->${chain[0].name}() cannot be evaluated; skipped`);
    }
  }
  for (const name of functionsWith(code, variable)) reading.warn(`changes made by ${name}() cannot be read`);
}
