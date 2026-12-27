import { quoteIdentifier } from "../../routes/connections/record-helpers.js";
import { sqlTextWriter } from "../../routes/connections/sql-literals.js";
import { mysqlExpressionSql } from "./mysql-expression.js";
import type { IndexSchema } from "./types.js";

type IndexRow = Pick<IndexSchema, "name" | "algorithm" | "is_unique" | "is_primary">;

export type PostgresqlIndexRow = IndexRow & {
  /** The parts that are columns, as names and as quoted SQL. Null when there are none. */
  columns: string[] | null;
  columns_sql: string | null;
  index_sql: string;
  /** Storage parameters, such as `fillfactor=70`. */
  options: string | null;
  /** The PRIMARY KEY, UNIQUE or EXCLUDE constraint that owns the index: the start of its statement and its rule. */
  constraint_sql: string | null;
  constraint_rule: string | null;
};

export type MysqlIndexRow = IndexRow & {
  is_visible: boolean;
  comment: string;
  parts: { position: number; column: string | null; expression: string | null; length: number | null; is_descending: boolean | null }[];
};

export type SqliteIndexRow = IndexRow & {
  is_partial: boolean;
  parts: { column: string | null; is_descending: boolean; collation: string }[];
  /** The CREATE INDEX statement as it was written. The index of a UNIQUE or PRIMARY KEY rule has none. */
  sql: string | null;
};

/** `column_name` lists the columns with commas between them, so a name with a comma or outer spaces reads as another one. */
const canBeListed = (columns: string[]) => columns.every(column => column === column.trim() && !column.includes(","));

/**
 * Compares what PostgreSQL says about an index with the text of an index on only its columns. PostgreSQL writes
 * everything it knows about the index into that text, so anything more than the columns makes the two differ.
 */
export function readPostgresqlIndex(row: PostgresqlIndexRow): IndexSchema {
  const { columns, columns_sql, index_sql, options, constraint_sql, constraint_rule, ...index } = row;
  const onlyColumns = `(${columns_sql})`;
  let rule: string, definition: string, isOnlyColumns: boolean;
  if (constraint_rule) {
    // The text of the index does not say that its constraint is EXCLUDE, DEFERRABLE or WITHOUT OVERLAPS. The text of
    // the constraint does, but leaves the storage parameters out, except for EXCLUDE.
    const storage = options && !constraint_rule.startsWith("EXCLUDE ") ? ` WITH (${options})` : "";
    rule = constraint_rule.replace(/(?= DEFERRABLE|$)/, () => storage);
    definition = `${constraint_sql} ${rule}`;
    isOnlyColumns = rule === `${index.is_primary ? "PRIMARY KEY" : "UNIQUE"} ${onlyColumns}`;
  } else {
    rule = index_sql.replace(/^.+? USING \S+ /s, "");
    // ONLY would leave the partitions of the table without the index.
    definition = index_sql.replace(/^(CREATE (?:UNIQUE )?INDEX (?:"(?:[^"]|"")*"|[^\s"]+) ON )ONLY /, "$1");
    isOnlyColumns = rule === onlyColumns && /^(?:btree|hash)$/.test(index.algorithm ?? "");
  }
  return isOnlyColumns && canBeListed(columns ?? [])
    ? { ...index, column_name: (columns ?? []).join(",") }
    : { ...index, column_name: rule, definition };
}

/** The same for MySQL, which returns the parts of an index one by one. `parser` is that of a FULLTEXT index. */
export function readMysqlIndex(row: MysqlIndexRow, table: string, sqlMode: string, parser = ""): IndexSchema {
  const { is_visible, comment, parts, ...index } = row;
  const quote = (name: string) => quoteIdentifier("mysql", name);
  const kind = /^(?:FULLTEXT|SPATIAL)$/.test(index.algorithm ?? "") ? `${index.algorithm} ` : "";
  const ordered = [...parts].sort((a, b) => a.position - b.position);
  const columns = ordered.map(part => part.column);
  const names = columns.filter(column => column !== null);

  const partsSql = ordered.map(part => {
    // MySQL returns a length of 32 for the column of a SPATIAL index, which takes none.
    const length = part.length && kind !== "SPATIAL " ? `(${part.length})` : "";
    const sql = part.column === null ? `(${mysqlExpressionSql(part.expression ?? "", sqlMode)})` : `${quote(part.column)}${length}`;
    return part.is_descending ? `${sql} DESC` : sql;
  }).join(", ");
  const options = [
    parser && ` WITH PARSER ${quote(parser)}`,
    comment && ` COMMENT ${sqlTextWriter("mysql", sqlMode)(comment)}`,
    !is_visible && " INVISIBLE",
  ].filter(Boolean).join("");
  if (!kind && !options && partsSql === names.map(quote).join(", ") && canBeListed(names)) return { ...index, column_name: names.join(",") };

  const rule = `(${partsSql})${options}`;
  const method = /^(?:BTREE|HASH)$/.test(index.algorithm ?? "") ? ` USING ${index.algorithm}` : "";
  const definition = index.is_primary
    ? `ALTER TABLE ${quote(table)} ADD PRIMARY KEY${method} ${rule}`
    : `CREATE ${kind || (index.is_unique ? "UNIQUE " : "")}INDEX ${quote(index.name)}${method} ON ${quote(table)} ${rule}`;
  return { ...index, column_name: rule, definition, columns };
}

const SQLITE_NAME = "(?:\"(?:[^\"]|\"\")*\"|`(?:[^`]|``)*`|\\[[^\\]]*\\]|[^\\s(]+)";
const SQLITE_INDEX_START = new RegExp(`^CREATE (?:UNIQUE )?INDEX ${SQLITE_NAME}\\s+ON\\s+${SQLITE_NAME}\\s*`, "i");

/** The same for SQLite, which keeps the statement of the index. */
export function readSqliteIndex(row: SqliteIndexRow): IndexSchema {
  const { is_partial, parts, sql, ...index } = row;
  const hasCollation = sql ? /\bcollate\b/i.test(sql) : parts.some(part => part.collation !== "BINARY");
  const isOnlyColumns = !is_partial && !hasCollation && parts.every(part => part.column !== null && !part.is_descending);
  const names = parts.map(part => part.column ?? "");
  if (isOnlyColumns && canBeListed(names)) return { ...index, column_name: names.join(",") };
  if (sql) return { ...index, column_name: sql.replace(SQLITE_INDEX_START, ""), definition: sql };
  // SQLite does not say whether the collation is that of the column or of the rule, so it is always shown.
  const rule = `(${parts.map((part, i) => `${quoteIdentifier("sqlite", names[i])}${part.collation === "BINARY" ? "" : ` COLLATE ${part.collation}`}${part.is_descending ? " DESC" : ""}`).join(", ")})`;
  return { ...index, column_name: rule, definition: `${index.is_primary ? "PRIMARY KEY" : "UNIQUE"} ${rule}` };
}
