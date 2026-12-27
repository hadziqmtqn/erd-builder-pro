import { recommendedDBMLEnumName } from './dbml-utils.js';
import type { Column, Index, Relation, Table } from './laravel-tables.js';

const identifier = (name: string) => `"${name.replaceAll('"', '\\"')}"`;

/** A comment on one line. DBML cannot escape a backslash, so one in front of a quote gets a space behind it. */
const note = (text: string) => `'${text.replace(/\s*[\r\n]+\s*/g, ' ').replace(/\\(?='|$)/g, '\\ ').replaceAll("'", "\\'")}'`;

function settings(...items: (string | false | undefined)[]) {
  const given = items.filter(Boolean);
  return given.length ? ` [${given.join(', ')}]` : '';
}

/**
 * The DBML type of each enum column, and the enums. DBML names an enum after its table and column, so two columns can ask for
 * the same name, such as order.item_status and order_item.status. They share the enum when it has the same values, and the
 * second gets a number when not, as on the canvas.
 */
function nameEnums(tables: Table[]) {
  const types = new Map<Column, string>();
  const enums = new Map<string, { name: string; values: string }>();
  for (const table of tables) for (const column of table.columns) {
    if (!column.values) continue;
    const values = column.values.map(value => `  "${value.replaceAll("'", "\\'")}"\n`).join('');
    const recommended = recommendedDBMLEnumName(table.name, column.name);
    let name = recommended;
    for (let number = 2; (enums.get(name.toLowerCase())?.values ?? values) !== values; number += 1) name = `${recommended}_${number}`;
    const known = enums.get(name.toLowerCase()) ?? { name, values };
    enums.set(name.toLowerCase(), known);
    types.set(column, known.name);
  }
  return { types, blocks: [...enums.values()].map(({ name, values }) => `Enum ${name} {\n${values}}`) };
}

function columnLine(column: Column, type: string) {
  return `  ${identifier(column.name)} ${type}${settings(
    column.primary && 'pk',
    !column.nullable && 'not null',
    column.unique && 'unique',
    column.defaultValue && `default: ${column.defaultValue}`,
    column.comment && `note: ${note(column.comment)}`,
  )}`;
}

function indexLine({ columns, unique, name }: Index) {
  return `    (${columns.map(identifier).join(', ')})${settings(unique && 'unique', name && `name: ${identifier(name)}`)}`;
}

function refLine(table: Table, { column, targetTable, targetColumn, onDelete, onUpdate }: Relation) {
  return `Ref: ${identifier(table.name)}.${identifier(column)} > ${identifier(targetTable)}.${identifier(targetColumn)}${settings(onDelete && `delete: ${onDelete}`, onUpdate && `update: ${onUpdate}`)}`;
}

export function tablesToDBML(tables: Table[]): string {
  const { types, blocks } = nameEnums(tables);
  const tableBlocks = tables.map(table => [
    `Table ${identifier(table.name)} {`,
    ...table.columns.map(column => columnLine(column, types.get(column) ?? column.type)),
    ...(table.indexes.length ? ['', '  Indexes {', ...table.indexes.map(indexLine), '  }'] : []),
    '}',
  ].join('\n'));
  const refs = tables.flatMap(table => table.relations.map(relation => refLine(table, relation)));
  return [...blocks, ...tableBlocks, ...refs].join('\n\n');
}
