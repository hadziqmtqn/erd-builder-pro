import { quoteIdentifier } from "./record-helpers.js";

type ForeignKey = { constraint_name: string; ref_table: string; ref_column: string; on_delete: string; on_update: string };

/**
 * The parent table of the foreign key `current` for SQL when that is in another database and `refTable` and `refColumn`
 * still point to it. The schema holds only the open database, so such a target cannot be checked there, only kept.
 */
export function keptOtherDatabaseSql(current: any, refTable: string, refColumn: string) {
  if (!current?.ref_schema || current.ref_table !== refTable || current.ref_column !== refColumn) return null;
  return [current.ref_schema, refTable.slice(current.ref_schema.length + 1)].map(name => quoteIdentifier("mysql", name)).join(".");
}

const constraintNames = (table: any): string[] => (table.foreign_keys || []).map((key: any) => String(key.constraint_name));

/** A foreign key name that no table in the database uses yet, within the 64 characters MySQL allows. */
function temporaryName(name: string, schema: any[]) {
  const used = new Set(schema.flatMap(constraintNames).map(item => item.toLowerCase()));
  let number = 1;
  while (used.has(`${name.slice(0, 55)}_tmp${number}`.toLowerCase())) number += 1;
  return `${name.slice(0, 55)}_tmp${number}`;
}

/**
 * The statements that turn the foreign key `current` into `next`, whose definition is `foreignKeySql`. The old key stays
 * when MySQL refuses the new one: MySQL commits every statement on its own, so the statement that adds the new key also
 * drops the old one. MySQL refuses that when both have the same name (in any case). The new key then gets a temporary
 * name first, so the table has a foreign key at every moment.
 */
export function replaceMysqlForeignKey(tableSql: string, current: ForeignKey, next: ForeignKey, foreignKeySql: string, tableSchema: any, schema: any[]) {
  // The panel sends the foreign key with every column save, so one that did not change is left alone.
  if ((Object.keys(next) as (keyof ForeignKey)[]).every(field => next[field] === current[field])) return [];
  // The panel shows one column. Saving that would replace a key over several columns with a weaker one.
  if (constraintNames(tableSchema).filter(name => name === current.constraint_name).length > 1) {
    throw new Error(`Foreign key "${current.constraint_name}" covers several columns and cannot be changed here`);
  }

  const replace = (from: string, to: string) =>
    `ALTER TABLE ${tableSql} DROP FOREIGN KEY ${quoteIdentifier("mysql", from)}, ADD CONSTRAINT ${quoteIdentifier("mysql", to)} ${foreignKeySql}`;
  if (current.constraint_name.toLowerCase() !== next.constraint_name.toLowerCase()) return [replace(current.constraint_name, next.constraint_name)];
  const temporary = temporaryName(next.constraint_name, schema);
  return [replace(current.constraint_name, temporary), replace(temporary, next.constraint_name)];
}
