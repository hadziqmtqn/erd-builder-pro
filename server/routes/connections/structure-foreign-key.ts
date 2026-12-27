import { keptOtherDatabaseSql, replaceMysqlForeignKey } from "./mysql-foreign-key.js";
import { assertIdentifier, quoteIdentifier, tableSqlFor } from "./record-helpers.js";

export type StructureForeignKeyPatch = {
  enabled?: boolean;
  ref_table?: string;
  ref_column?: string;
  constraint_name?: string | null;
  on_delete?: string | null;
  on_update?: string | null;
};

const FK_ACTIONS = new Set(["CASCADE", "SET NULL", "SET DEFAULT", "RESTRICT", "NO ACTION"]);

function fkAction(value: any) {
  const action = String(value || "NO ACTION").trim().toUpperCase();
  if (!FK_ACTIONS.has(action)) throw new Error("Invalid foreign key action");
  return action;
}

/**
 * The statements for the foreign key of a column. The panel sends the key with every save of its column, so one that did
 * not change is left alone: the database keeps it, also when the column or the table gets another name.
 */
export function foreignKeyStatements(
  type: string,
  tableNameSql: string,
  patch: StructureForeignKeyPatch | undefined,
  column: { current: any; defaultName: string; columnSql: string; keepsType: boolean; hasTypeOf: (other: any) => boolean },
  tableSchema: any,
  schema: any[],
): string[] {
  const { current } = column;
  const dropSql = current
    ? [`ALTER TABLE ${tableNameSql} DROP ${type === "postgresql" ? "CONSTRAINT IF EXISTS" : "FOREIGN KEY"} ${quoteIdentifier(type, current.constraint_name)}`]
    : [];
  if (!patch?.enabled) return dropSql;

  const next = {
    constraint_name: String(patch.constraint_name || column.defaultName),
    ref_table: String(patch.ref_table || ""),
    ref_column: String(patch.ref_column || ""),
    on_delete: fkAction(patch.on_delete),
    on_update: fkAction(patch.on_update),
  };
  const unchanged = Boolean(current) && (Object.keys(next) as (keyof typeof next)[]).every(field => next[field] === current[field]);
  if (unchanged && column.keepsType) return [];

  const refTable = schema.find((item: any) => item.table_name === next.ref_table);
  const otherDatabaseSql = keptOtherDatabaseSql(current, next.ref_table, next.ref_column);
  if (!unchanged) assertIdentifier(next.constraint_name, "foreign key constraint name");
  if (!otherDatabaseSql) {
    if (!unchanged) {
      // ref_table may be a schema-qualified key (see the PostgreSQL connector).
      assertIdentifier(String(refTable?.base_name ?? next.ref_table), "referenced table");
      assertIdentifier(next.ref_column, "referenced column");
    }
    const refColumn = refTable?.columns?.find((item: any) => item.name === next.ref_column);
    if (schema.length > 0 && !refColumn) throw new Error("Invalid referenced column");
    if (refColumn && !column.hasTypeOf(refColumn)) throw new Error("Foreign key column type must match the referenced column type");
  }
  if (unchanged) return [];

  // The panel shows one column. Saving that would replace a key over several columns with a weaker one.
  if (current && tableSchema.foreign_keys.filter((fk: any) => fk.constraint_name === current.constraint_name).length > 1) {
    throw new Error(`Foreign key "${current.constraint_name}" covers several columns and cannot be changed here`);
  }
  const parentSql = otherDatabaseSql ?? (refTable ? tableSqlFor(type, refTable) : quoteIdentifier(type, next.ref_table));
  const foreignKeySql = `FOREIGN KEY (${column.columnSql}) REFERENCES ${parentSql} (${quoteIdentifier(type, next.ref_column)}) ON DELETE ${next.on_delete} ON UPDATE ${next.on_update}${current?.deferrable ? ` ${current.deferrable}` : ""}`;
  if (current && type === "mysql") return replaceMysqlForeignKey(tableNameSql, current, next, foreignKeySql, schema);
  // PostgreSQL runs both in one transaction, so the old key is back when it refuses the new one.
  return [...dropSql, `ALTER TABLE ${tableNameSql} ADD CONSTRAINT ${quoteIdentifier(type, next.constraint_name)} ${foreignKeySql}`];
}
