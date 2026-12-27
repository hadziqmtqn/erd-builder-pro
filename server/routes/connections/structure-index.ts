import { splitIndexColumns } from "../../../shared/db-client-indexes.js";
import { assertIdentifier, quoteIdentifier, tableSqlFor } from "./record-helpers.js";

export type StructureIndexPatch = {
  name?: string;
  columns?: string[] | string;
  is_unique?: boolean;
  algorithm?: string | null;
};

type IndexKind = Pick<StructureIndexPatch, "is_unique" | "algorithm">;

const INDEX_ALGORITHMS = new Set(["", "btree", "hash"]);

const algorithmOf = (index: IndexKind) => String(index.algorithm || "").toLowerCase();

/** The same text for two indexes that differ only in their name. */
const signature = (index: IndexKind, columns: string[] | string | undefined) =>
  JSON.stringify([algorithmOf(index), Boolean(index.is_unique), splitIndexColumns(columns)]);

/**
 * The statement for a new index on `columns`. MySQL commits every statement on its own, so there the old index
 * `replacedName` is dropped by the statement that adds the new one.
 */
export function createIndexSql(type: string, table: string, name: string, columns: string[], index: IndexKind, replacedName = "") {
  const algorithm = algorithmOf(index);
  const unique = index.is_unique ? "UNIQUE " : "";
  const columnSql = columns.map(column => quoteIdentifier(type, column)).join(", ");
  return type === "postgresql"
    ? `CREATE ${unique}INDEX ${quoteIdentifier(type, name)} ON ${table}${algorithm ? ` USING ${algorithm}` : ""} (${columnSql})`
    : `ALTER TABLE ${table} ${replacedName ? `DROP INDEX ${quoteIdentifier(type, replacedName)}, ` : ""}ADD ${unique}INDEX ${quoteIdentifier(type, name)}${algorithm ? ` USING ${algorithm.toUpperCase()}` : ""} (${columnSql})`;
}

export function buildIndexStatements(type: string, tableSchema: any, patch: { indexName?: string; index?: StructureIndexPatch; deleteIndexName?: string }) {
  if (type !== "postgresql" && type !== "mysql") throw new Error("Structure editing is only supported for PostgreSQL and MySQL catalogs");
  assertIdentifier(String(tableSchema.base_name ?? tableSchema.table_name ?? ""), "table name");
  const table = tableSqlFor(type, tableSchema);
  const indexes: any[] = tableSchema.indexes || [];
  const find = (value: string) => {
    assertIdentifier(value, "index name");
    const index = indexes.find(item => item.name === value);
    if (!index || index.is_primary) throw new Error("Invalid index name");
    return index;
  };
  // PostgreSQL keeps an index in the schema of its table.
  const indexSql = (indexName: string) => tableSqlFor(type, { table_name: indexName, table_schema: tableSchema.table_schema });

  if (patch.deleteIndexName) {
    const { name, definition } = find(String(patch.deleteIndexName));
    if (type === "mysql") return [`DROP INDEX ${quoteIdentifier(type, name)} ON ${table}`];
    // PostgreSQL refuses to drop the index of a constraint.
    return [definition?.startsWith("ALTER TABLE ") ? `ALTER TABLE ${table} DROP CONSTRAINT ${quoteIdentifier(type, name)}` : `DROP INDEX ${indexSql(name)}`];
  }
  if (!patch.index) return [];

  const { index } = patch;
  const name = String(index.name || "");
  assertIdentifier(name, "index name");
  const current = patch.indexName && patch.indexName !== "__new__" ? find(String(patch.indexName)) : null;
  if (current?.definition && (index.columns !== undefined || index.is_unique !== undefined || index.algorithm !== undefined)) {
    throw new Error(`Index "${current.name}" is more than its columns, so it can only be renamed or deleted`);
  }
  const nextSignature = signature(index, index.columns);
  if (current && (current.definition || nextSignature === signature(current, current.column_name))) {
    if (name === current.name) return [];
    return [type === "postgresql"
      ? `ALTER INDEX ${indexSql(current.name)} RENAME TO ${quoteIdentifier(type, name)}`
      : `ALTER TABLE ${table} RENAME INDEX ${quoteIdentifier(type, current.name)} TO ${quoteIdentifier(type, name)}`];
  }

  const columns = splitIndexColumns(index.columns);
  if (columns.length === 0) throw new Error("Index columns are required");
  for (const column of columns) {
    assertIdentifier(column, "index column");
    if (!(tableSchema.columns || []).some((item: any) => item.name === column)) throw new Error(`Invalid index column: ${column}`);
  }
  if (!INDEX_ALGORITHMS.has(algorithmOf(index))) throw new Error("Invalid index algorithm");
  const duplicate = indexes.find(item =>
    !item.is_primary && item.name !== name && item.name !== current?.name && signature(item, item.column_name) === nextSignature);
  if (duplicate) throw new Error(`Duplicate index definition: ${duplicate.name}`);

  const create = createIndexSql(type, table, name, columns, index, current?.name);
  return type === "postgresql" && current ? [`DROP INDEX ${indexSql(current.name)}`, create] : [create];
}
