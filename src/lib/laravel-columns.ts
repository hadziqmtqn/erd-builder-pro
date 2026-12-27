import { formatDBMLDefault } from './dbml-utils.js';
import { columnOfModel, tableOfModel } from './laravel-names.js';
import { argument, DynamicName, readItems, readName, readText, type Call } from './laravel-php.js';
import { addColumn, addIndex, dropIndex, findColumn, keyName, type Column, type Reading, type Table } from './laravel-tables.js';

const TYPES: Record<string, string> = {
  biginteger: 'BIGINT', unsignedbiginteger: 'BIGINT', integer: 'INT', unsignedinteger: 'INT',
  mediuminteger: 'MEDIUMINT', unsignedmediuminteger: 'MEDIUMINT', smallinteger: 'SMALLINT',
  unsignedsmallinteger: 'SMALLINT', tinyinteger: 'TINYINT', unsignedtinyinteger: 'TINYINT',
  string: 'VARCHAR', char: 'CHAR', tinytext: 'TEXT', text: 'TEXT', mediumtext: 'TEXT', longtext: 'TEXT',
  boolean: 'BOOLEAN', date: 'DATE', datetime: 'TIMESTAMP', datetimetz: 'TIMESTAMP',
  timestamp: 'TIMESTAMP', timestamptz: 'TIMESTAMP', time: 'TIME', timetz: 'TIME', year: 'INT',
  decimal: 'DECIMAL', unsigneddecimal: 'DECIMAL', float: 'FLOAT', double: 'DOUBLE',
  uuid: 'UUID', ulid: 'ULID', json: 'JSON', jsonb: 'JSON', binary: 'BINARY', enum: 'ENUM', set: 'ENUM',
  ipaddress: 'VARCHAR', macaddress: 'VARCHAR', remembertoken: 'VARCHAR(100)',
  softdeletes: 'TIMESTAMP', softdeletestz: 'TIMESTAMP', softdeletesdatetime: 'TIMESTAMP',
  foreignid: 'BIGINT', foreignuuid: 'UUID', foreignulid: 'ULID',
  foreignidfor: 'BIGINT', foreignuuidfor: 'UUID', foreignulidfor: 'ULID',
};

const PRIMARY_KEYS: Record<string, string> = {
  id: 'BIGINT', bigincrements: 'BIGINT', increments: 'INT', integerincrements: 'INT', mediumincrements: 'MEDIUMINT',
  smallincrements: 'SMALLINT', tinyincrements: 'TINYINT',
};

const SPATIAL = /^(?:geometry|geography|point|linestring|polygon|geometrycollection|multipoint|multilinestring|multipolygonz?)$/;

/** The columns that Laravel names itself when the call does not. */
const DEFAULT_NAMES: Record<string, string> = {
  id: 'id', uuid: 'uuid', ulid: 'ulid', ipaddress: 'ip_address', macaddress: 'mac_address', remembertoken: 'remember_token',
  softdeletes: 'deleted_at', softdeletestz: 'deleted_at', softdeletesdatetime: 'deleted_at',
};

/** The arguments with the length of a column, and the value of each when it is not given. */
const LENGTHS: Record<string, [name: string, value: string][]> = {
  string: [['length', '']], char: [['length', '']],
  decimal: [['total', '8'], ['places', '2']], unsigneddecimal: [['total', '8'], ['places', '2']],
};

/** The class that foreignIdFor() and its relatives get, without its namespace. */
export function modelOf(call: Call): string {
  const model = /(?:^|\\)(\w+)::class$/.exec(argument(call, 0, 'model'));
  if (!model) throw new DynamicName();
  return model[1];
}

/** The column of foreignIdFor() and its relatives. */
export function columnForModel(call: Call): string {
  const column = argument(call, 1, 'column');
  return column ? readName(column) : columnOfModel(modelOf(call));
}

function columnNameOf(call: Call): string {
  if (call.name.endsWith('for')) return columnForModel(call);
  const name = argument(call, 0, 'column', 'name');
  return name || !DEFAULT_NAMES[call.name] ? readName(name) : DEFAULT_NAMES[call.name];
}

/** The type that foreignIdFor() takes from the key of a model: the one of its table, as far as that is known. */
function keyTypeOf(reading: Reading, call: Call): string {
  const model = /::class$/.test(argument(call, 0, 'model')) ? modelOf(call) : '';
  const type = findColumn(reading.tables.get(tableOfModel(model)), 'id')?.type ?? 'BIGINT';
  if (type.endsWith('INT')) return 'BIGINT';
  return type === 'ULID' ? type : 'UUID';
}

/** What the DBML text cannot hold in a value of an enum: it ends the value there, or makes the whole schema unreadable. */
const NOT_IN_ENUM = /^$|[",\r\n]|\/\/|\s\[|\\$/;

/** The values of an enum. Nothing when only running the migration can tell them, or when DBML cannot hold them. */
function readValues(reading: Reading, call: Call): string[] | undefined {
  const values = readItems(argument(call, 1, 'allowed')).map(value => /^-?\d+(?:\.\d+)?$/.test(value) ? value : readText(value));
  const written = `$table->${call.name}(${argument(call, 0, 'column')})`;
  if (!values.length || values.includes(null)) reading.warn(`dynamic values for ${written} cannot be evaluated; mapped to VARCHAR`);
  else if (values.some(value => NOT_IN_ENUM.test(value!))) reading.warn(`values DBML cannot hold for ${written}; mapped to VARCHAR`);
  else return [...new Set(values as string[])];
}

function readType(reading: Reading, call: Call, column: string): Pick<Column, 'type' | 'values'> {
  if (SPATIAL.test(call.name)) {
    reading.warn(`$table->${call.name}(${argument(call, 0, 'column')}) has no type in DBML; mapped to VARCHAR`);
    return { type: 'VARCHAR' };
  }
  if (call.name === 'foreignidfor') return { type: keyTypeOf(reading, call) };
  const type = PRIMARY_KEYS[call.name] ?? TYPES[call.name];
  if (type === 'ENUM') {
    const values = readValues(reading, call);
    return values ? { type, values } : { type: 'VARCHAR' };
  }
  const lengths = (LENGTHS[call.name] ?? []).map(([name, value], index) => argument(call, index + 1, name) || value).filter(length => length && !/^null$/i.test(length));
  if (lengths.every(length => /^\d+$/.test(length))) return { type: lengths.length ? `${type}(${lengths.join(',')})` : type };
  reading.leaveOut(`length of ${column}`);
  return { type };
}

/** A default as DBML writes it. Null when only running the migration can tell it, or when DBML cannot hold it. */
function readDefault(value: string): string | null {
  const text = readText(value);
  if (text !== null) return /\\'|[\r\n]/.test(text) ? null : formatDBMLDefault(`'${text.replaceAll("'", "\\'")}'`);
  if (/^(?:true|false|null|-?\d+(?:\.\d+)?)$/i.test(value)) return value.toLowerCase();
  const raw = /^(?:\\?(?:\w+\\)*DB::raw|new\s+\\?(?:\w+\\)*Expression)\s*\(([\s\S]*)\)$/i.exec(value);
  const expression = raw && readText(raw[1]);
  return expression ? formatDBMLDefault(expression.replace(/\s+/g, ' ').trim()) : null;
}

/** Adds or changes the column that a chain describes, with its index. Null when the reader does not know the call. */
export function applyColumn(reading: Reading, table: Table, [first, ...modifiers]: Call[]): Column | null {
  if (!TYPES[first.name] && !PRIMARY_KEYS[first.name] && !SPATIAL.test(first.name)) return null;
  const name = columnNameOf(first);
  const label = `${table.name}.${name}`;
  const nullable = /^(?:softdeletes|remembertoken)/.test(first.name);
  // Without values of its own, a column that change() gives another type stops being an enum.
  const column: Column = { name, values: undefined, ...readType(reading, first, label), nullable };
  const isCounter = first.name.endsWith('integer') && /^true$/i.test(argument(first, 1, 'autoIncrement'));
  if (PRIMARY_KEYS[first.name] || isCounter) column.primary = true;

  for (const call of modifiers) {
    const value = argument(call, 0, 'value', 'comment');
    if (call.name === 'nullable') column.nullable = !/^false$/i.test(value);
    else if (call.name === 'autoincrement') column.primary = true;
    else if (call.name === 'usecurrent') column.defaultValue = '`CURRENT_TIMESTAMP`';
    else if (call.name === 'default') {
      column.defaultValue = readDefault(value) ?? undefined;
      if (!column.defaultValue) reading.leaveOut(`default of ${label}`);
    } else if (call.name === 'comment') {
      column.comment = readText(value) ?? undefined;
      if (column.comment === undefined) reading.leaveOut(`comment of ${label}`);
    }
  }

  // Laravel makes only the first of these, and `false` drops it from a column that is changed.
  const key = ['primary', 'unique', 'index'].map(kind => modifiers.find(call => call.name === kind)).find(Boolean);
  const keyValue = key ? argument(key, 0, 'indexName', 'value') : '';
  const isDropped = /^false$/i.test(keyValue) && modifiers.some(call => call.name === 'change');
  if (key?.name === 'primary') column.primary = !isDropped;
  if (key?.name === 'unique' && !isDropped) column.unique = keyName(table.name, [name], 'unique', readText(keyValue) ?? '');
  addColumn(table, column);
  if (key && key.name !== 'primary' && isDropped) dropIndex(table, keyName(table.name, [name], key.name as 'index' | 'unique'));
  if (key?.name === 'index' && !isDropped) addIndex(table, [name], 'index', readText(keyValue) ?? '');
  return column;
}
