export type DbType = "postgresql" | "mysql" | "sqlite";

export interface ConnectionInfo {
  type: DbType;
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database: string;
  environment?: "local" | "development" | "staging" | "production";
  safeMode?: "normal" | "protected" | "read-only";
  sslMode?: "disable" | "require" | "verify-ca" | "verify-full";
  sslCa?: string;
  sslCert?: string;
  sslKey?: string;
  queryTimeoutMs?: number;
}

export interface ForeignKeySchema {
  column: string;
  /** The `table_name` of the parent, or `database.table` when `ref_schema` is there. */
  ref_table: string;
  /** Empty when the database itself cannot tell which column a SQLite key points to. */
  ref_column: string;
  /** MySQL: the database of the parent, only when that is not the open one. The schema then has no such table. */
  ref_schema?: string;
  constraint_name?: string;
  on_delete?: string;
  on_update?: string;
  /** PostgreSQL: `DEFERRABLE` or `DEFERRABLE INITIALLY DEFERRED`. Only there when the foreign key is deferrable. */
  deferrable?: string;
}

export interface ColumnSchema {
  name: string;
  type: string;
  full_type?: string | null;
  character_set?: string | null;
  collation?: string | null;
  column_default?: string | null;
  /** The SQL that gives the column the same default again. A column that has it keeps its default when a save leaves `column_default` out. */
  default_sql?: string | null;
  extra?: string | null;
  /** PostgreSQL: the clause of an identity or generated column, such as `GENERATED ALWAYS AS IDENTITY`. Such a column has no default. */
  generated_sql?: string | null;
  comment?: string | null;
  is_pk: boolean;
  is_nullable: boolean;
  sort_order: number;
  max_length?: number | null;
  numeric_precision?: number | null;
  numeric_scale?: number | null;
  is_generated?: boolean;
  enum_values?: string[] | string | null;
  is_fk?: boolean;
  ref_table?: string;
  ref_column?: string;
}

export interface IndexSchema {
  name: string;
  algorithm?: string | null;
  is_unique: boolean;
  is_primary?: boolean;
  /** The columns, separated by commas. With `definition`, everything the index is made of, such as `(email) WHERE (active)`. */
  column_name: string;
  /**
   * The statement that makes the index again. Only there when an index on its columns would be another one: it has an
   * expression, WHERE, INCLUDE, DESC, a prefix length and so on. Such an index can be renamed or deleted, never rewritten.
   * SQLite has no statement for the index of a UNIQUE or PRIMARY KEY rule, so there it is the rule.
   */
  definition?: string;
  /** MySQL, next to `definition`: the column of each part, null for an expression. */
  columns?: (string | null)[];
}

export function erdColumnType(column: ColumnSchema): string {
  const fullType = String(column.full_type || '').trim();
  const hasEnumValues = Array.isArray(column.enum_values) ? column.enum_values.length > 0 : Boolean(column.enum_values);
  const rawType = hasEnumValues && /^user-defined$/i.test(fullType)
    ? 'ENUM'
    : !fullType || /^user-defined$/i.test(fullType) ? String(column.type || 'VARCHAR') : fullType;
  return rawType
    .replace(/\([^)]*\)/g, '')
    .replace(/^character varying\b/i, 'VARCHAR')
    .replace(/^character\b/i, 'CHAR')
    .replace(/^integer\b/i, 'INT')
    .replace(/^double precision\b/i, 'DOUBLE')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

export interface TableSchema {
  table_name: string;
  table_schema?: string;
  /** Unqualified name for SQL when table_name is schema-qualified (PostgreSQL non-public schemas). */
  base_name?: string;
  comment?: string | null;
  columns: ColumnSchema[];
  foreign_keys?: ForeignKeySchema[];
  indexes?: IndexSchema[];
  checks?: { name?: string | null; expression: string }[];
}

export interface ConnectorClient {
  client: any;
  release: () => void;
  cancel?: () => Promise<void>;
}

export interface DbConnector {
  connect(info: ConnectionInfo): Promise<ConnectorClient>;
  test(info: ConnectionInfo): Promise<string>;
  fetchSchema(client: any, info: ConnectionInfo): Promise<TableSchema[]>;
}
