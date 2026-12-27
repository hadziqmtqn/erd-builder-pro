type RecordFilterInput = {
  enabled?: boolean;
  column?: string;
  operator?: string;
  value?: string;
  value2?: string;
};

type RecordSortInput = {
  column?: string;
  direction?: string;
};

type TableInfo = {
  dataSize: number | null;
  indexSize: number | null;
  totalSize: number | null;
};

const INTEGER_TYPES = new Set(["smallint", "integer", "int", "bigint", "serial", "bigserial", "smallserial", "tinyint", "mediumint"]);
const NUMERIC_TYPES = new Set(["decimal", "numeric", "real", "double precision", "double", "float", "money"]);
const DECIMAL_TYPES = new Set(["decimal", "numeric"]);
const INTEGER_TEXT = /^[+-]?\d+$/;
const DECIMAL_TEXT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const DATE_TYPES = new Set(["date"]);
const TIME_TYPES = new Set(["time", "time without time zone", "time with time zone"]);
const DATETIME_TYPES = new Set(["timestamp", "timestamp without time zone", "timestamp with time zone", "datetime"]);

const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_$]*$/;

export function assertIdentifier(value: string, label: string) {
  if (!IDENTIFIER_RE.test(value || "")) throw new Error(`Invalid ${label}`);
}

export function quoteIdentifier(type: string, name: string) {
  return type === "mysql" ? `\`${name.replace(/`/g, "``")}\`` : `"${name.replace(/"/g, '""')}"`;
}

// Quoted table reference for SQL; PostgreSQL tables are always schema-qualified so public.users and tenant.users never mix.
export function tableSqlFor(type: string, tableSchema: { table_name: string; table_schema?: string; base_name?: string }) {
  const name = tableSchema.base_name ?? tableSchema.table_name;
  return type === "postgresql" && tableSchema.table_schema
    ? `${quoteIdentifier(type, tableSchema.table_schema)}.${quoteIdentifier(type, name)}`
    : quoteIdentifier(type, name);
}

function quoteSqliteValue(value: string) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function splitList(value = "") {
  return value.split(",").map(item => item.trim()).filter(Boolean);
}

function parseMySqlEnumValues(columnType: any) {
  if (Array.isArray(columnType)) return columnType.map(String);
  const match = String(columnType || "").match(/^(?:enum|set)\((.*)\)$/i);
  if (!match) return [];
  return [...match[1].matchAll(/'((?:''|[^'])*)'/g)].map(item => item[1].replace(/''/g, "'"));
}

function isBooleanColumn(type: string, column: any) {
  const columnType = String(column.type || "").toLowerCase();
  const fullType = String(column.full_type || column.enum_values || "").toLowerCase();
  return columnType === "boolean" || columnType === "bool" || (type === "mysql" && /^tinyint\(1\)/.test(fullType));
}

function isValidDateText(value: string) {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return date.getUTCFullYear() === Number(match[1]) &&
    date.getUTCMonth() + 1 === Number(match[2]) &&
    date.getUTCDate() === Number(match[3]);
}

function isValidTimeText(value: string) {
  return /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,6})?)?$/.test(value);
}

function isValidDateTimeText(value: string) {
  const match = value.match(/^(\d{4}-\d{2}-\d{2})[ T]((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?)([+-]\d{2}(?::?\d{2}){0,2}|Z)?$/);
  return !!match && isValidDateText(match[1]) && isValidTimeText(match[2]);
}

export function validateRecordValues(type: string, values: Record<string, any>, columnByName: Map<string, any>, allowPrimaryKey = false) {
  const normalized: Record<string, any> = {};
  for (const [columnName, value] of Object.entries(values)) {
    const column = columnByName.get(columnName);
    if (!column) throw new Error(`Invalid update column: ${columnName}`);
    if (column.is_pk && !allowPrimaryKey) throw new Error(`Primary key column cannot be updated: ${columnName}`);
    if (column.is_generated) throw new Error(`Generated column cannot be updated: ${columnName}`);
    if ((value === null || value === undefined) && !column.is_nullable) throw new Error(`Column cannot be null: ${columnName}`);
    if (value === null || value === undefined) {
      normalized[columnName] = null;
      continue;
    }

    const columnType = String(column.type || "").toLowerCase();
    const fullType = String(column.full_type || column.enum_values || "").toLowerCase();
    if (isBooleanColumn(type, column)) {
      if (value !== 0 && value !== 1) throw new Error(`Boolean column must be 0 or 1: ${columnName}`);
      normalized[columnName] = type === "postgresql" ? value === 1 : value;
      continue;
    }

    const enumValues = Array.isArray(column.enum_values) ? column.enum_values : parseMySqlEnumValues(column.enum_values);
    if (enumValues.length) {
      const values = columnType === "set" ? String(value).split(",").filter(Boolean) : [String(value)];
      if (values.some(item => !enumValues.includes(item))) throw new Error(`Invalid enum value for ${columnName}`);
    }

    if (typeof value === "string" && column.max_length && value.length > Number(column.max_length)) {
      throw new Error(`Value too long for ${columnName}; max ${column.max_length} characters`);
    }
    // Exact types accept numeric text so BIGINT/DECIMAL values beyond JS number precision round-trip unchanged.
    if (INTEGER_TYPES.has(columnType) && !(typeof value === "number" ? Number.isSafeInteger(value) : typeof value === "string" && INTEGER_TEXT.test(value))) {
      throw new Error(`Column must be an integer: ${columnName}`);
    }
    if (NUMERIC_TYPES.has(columnType) && !(typeof value === "number" ? Number.isFinite(value) : DECIMAL_TYPES.has(columnType) && typeof value === "string" && DECIMAL_TEXT.test(value))) {
      throw new Error(`Column must be numeric: ${columnName}`);
    }
    if (DECIMAL_TYPES.has(columnType) && column.numeric_precision) {
      const [whole, fraction = ""] = String(value).replace(/^[+-]/, "").split(".");
      const wholeDigits = whole.replace(/^0+/, "").length;
      const scale = column.numeric_scale === null || column.numeric_scale === undefined ? 0 : Number(column.numeric_scale);
      if (wholeDigits + fraction.length > Number(column.numeric_precision) || wholeDigits > Number(column.numeric_precision) - scale) {
        throw new Error(`Value exceeds numeric precision for ${columnName}`);
      }
      if (column.numeric_scale !== null && column.numeric_scale !== undefined && fraction.length > Number(column.numeric_scale)) {
        throw new Error(`Value exceeds numeric scale for ${columnName}`);
      }
    }
    if (type === "mysql" && INTEGER_TYPES.has(columnType) && fullType.includes("unsigned") && value < 0) {
      throw new Error(`Column must be unsigned: ${columnName}`);
    }
    if (DATE_TYPES.has(columnType) && !isValidDateText(String(value))) {
      throw new Error(`Column must be a date in YYYY-MM-DD format: ${columnName}`);
    }
    if (TIME_TYPES.has(columnType) && !isValidTimeText(String(value))) {
      throw new Error(`Column must be a time in HH:MM[:SS] format: ${columnName}`);
    }
    if (DATETIME_TYPES.has(columnType) && !isValidDateTimeText(String(value))) {
      throw new Error(`Column must be a timestamp/datetime value: ${columnName}`);
    }
    if ((columnType === "json" || columnType === "jsonb") && typeof value === "string") {
      try { JSON.parse(value); } catch { throw new Error(`Column must contain valid JSON: ${columnName}`); }
    }
    normalized[columnName] = value;
  }
  return normalized;
}

// Pages are only stable with a total order: default to the primary key and use it as tie-breaker for
// non-unique sorts. Tables without a primary key keep the database's (unstable) order.
export function buildRecordOrder(type: string, sort: RecordSortInput | undefined, allowedColumns: Set<string>, primaryKey: string[] = []) {
  const parts: string[] = [];
  if (sort?.column) {
    const direction = String(sort.direction || "").toLowerCase();
    if (!allowedColumns.has(sort.column)) throw new Error(`Invalid sort column: ${sort.column}`);
    if (direction !== "asc" && direction !== "desc") throw new Error("Invalid sort direction");
    parts.push(`${quoteIdentifier(type, sort.column)} ${direction.toUpperCase()}`);
  }
  for (const column of primaryKey) {
    if (column !== sort?.column && allowedColumns.has(column)) parts.push(`${quoteIdentifier(type, column)} ASC`);
  }
  return parts.length ? ` ORDER BY ${parts.join(", ")}` : "";
}

// Columns that must be reset with the SQL DEFAULT keyword (not a literal string). Generated and primary-key columns are refused.
export function validateDefaultColumns(columns: unknown, columnByName: Map<string, any>, values: Record<string, any> = {}) {
  if (columns === undefined) return [];
  if (!Array.isArray(columns) || columns.some(column => typeof column !== "string")) throw new Error("defaults must be a list of column names");
  for (const name of columns) {
    const column = columnByName.get(name);
    if (!column) throw new Error(`Invalid default column: ${name}`);
    if (column.is_pk) throw new Error(`Primary key column cannot be reset to default: ${name}`);
    if (column.is_generated) throw new Error(`Generated column cannot be reset to default: ${name}`);
    if (name in values) throw new Error(`Column cannot have both a value and DEFAULT: ${name}`);
  }
  return [...new Set(columns as string[])];
}

export function buildRecordUpdate(type: string, values: Record<string, any>, key: Record<string, any>, allowedColumns: Set<string>, defaults: string[] = []) {
  const params: any[] = [];
  const placeholder = () => type === "postgresql" ? `$${params.length}` : "?";
  const valueRef = (value: any) => {
    params.push(value);
    return placeholder();
  };

  const set = Object.entries(values).map(([column, value]) => {
    if (!allowedColumns.has(column)) throw new Error(`Invalid update column: ${column}`);
    return `${quoteIdentifier(type, column)} = ${valueRef(value)}`;
  });
  for (const column of defaults) {
    if (!allowedColumns.has(column)) throw new Error(`Invalid update column: ${column}`);
    set.push(`${quoteIdentifier(type, column)} = DEFAULT`);
  }
  const where = Object.entries(key).map(([column, value]) => {
    if (!allowedColumns.has(column)) throw new Error(`Invalid key column: ${column}`);
    return `${quoteIdentifier(type, column)} = ${valueRef(value)}`;
  });

  if (set.length === 0) throw new Error("No update values provided");
  if (where.length === 0) throw new Error("No record key provided");

  return { sql: ` SET ${set.join(", ")} WHERE ${where.join(" AND ")}`, params };
}

export function buildRecordInsert(type: string, values: Record<string, any>, allowedColumns: Set<string>) {
  const params: any[] = [];
  const placeholder = () => type === "postgresql" ? `$${params.length}` : "?";
  const valueRef = (value: any) => {
    params.push(value);
    return placeholder();
  };
  const columns = Object.keys(values);
  if (columns.length === 0) throw new Error("No insert values provided");
  for (const column of columns) {
    if (!allowedColumns.has(column)) throw new Error(`Invalid insert column: ${column}`);
  }
  return {
    sql: ` (${columns.map(column => quoteIdentifier(type, column)).join(", ")}) VALUES (${columns.map(column => valueRef(values[column])).join(", ")})`,
    params,
  };
}

export function buildRecordDelete(type: string, key: Record<string, any>, allowedColumns: Set<string>) {
  const params: any[] = [];
  const placeholder = () => type === "postgresql" ? `$${params.length}` : "?";
  const where = Object.entries(key).map(([column, value]) => {
    if (!allowedColumns.has(column)) throw new Error(`Invalid key column: ${column}`);
    params.push(value);
    return `${quoteIdentifier(type, column)} = ${placeholder()}`;
  });
  if (where.length === 0) throw new Error("No record key provided");
  return { sql: ` WHERE ${where.join(" AND ")}`, params };
}

export function buildRecordWhere(type: string, filters: RecordFilterInput[] | undefined, allowedColumns: Set<string>, search?: { value?: string; columns?: string[] }) {
  const clauses: string[] = [];
  const params: string[] = [];
  const placeholder = () => type === "postgresql" ? `$${params.length}` : "?";
  const valueRef = (value: string) => {
    params.push(value);
    return type === "sqlite" ? quoteSqliteValue(value) : placeholder();
  };

  for (const filter of filters || []) {
    if (!filter?.enabled) continue;
    const column = String(filter.column || "");
    const operator = String(filter.operator || "").toUpperCase();
    if (!column || !allowedColumns.has(column)) throw new Error(`Invalid filter column: ${column}`);

    const columnSql = quoteIdentifier(type, column);
    // PostgreSQL has no ILIKE for numbers, dates or booleans (the default first-column filter hits an integer id),
    // so text matching goes through a cast; MySQL converts implicitly.
    const textSql = type === "postgresql" ? `CAST(${columnSql} AS TEXT)` : columnSql;
    const value = String(filter.value ?? "");
    const value2 = String(filter.value2 ?? "");

    if (["=", "!=", "<>", ">", ">=", "<", "<="].includes(operator)) {
      if (!value) continue;
      clauses.push(`${columnSql} ${operator} ${valueRef(value)}`);
    } else if (operator === "LIKE" || operator === "NOT LIKE") {
      if (!value) continue;
      const sqlOperator = type === "postgresql" ? operator.replace("LIKE", "ILIKE") : operator;
      clauses.push(`${textSql} ${sqlOperator} ${valueRef(value)}`);
    } else if (operator === "CONTAINS" || operator === "NOT CONTAINS") {
      if (!value) continue;
      const sqlOperator = operator === "NOT CONTAINS" ? "NOT LIKE" : "LIKE";
      clauses.push(`${textSql} ${type === "postgresql" ? sqlOperator.replace("LIKE", "ILIKE") : sqlOperator} ${valueRef(`%${value}%`)}`);
    } else if (operator === "IN" || operator === "NOT IN") {
      const values = splitList(value);
      if (values.length === 0) continue;
      clauses.push(`${columnSql} ${operator} (${values.map(valueRef).join(", ")})`);
    } else if (operator === "BETWEEN" || operator === "NOT BETWEEN") {
      if (!value || !value2) continue;
      clauses.push(`${columnSql} ${operator} ${valueRef(value)} AND ${valueRef(value2)}`);
    } else if (operator === "IS") {
      clauses.push(`${columnSql} IS NULL`);
    } else if (operator === "IS NOT") {
      clauses.push(`${columnSql} IS NOT NULL`);
    } else {
      throw new Error(`Invalid filter operator: ${operator}`);
    }
  }

  // Free-text lookup (FK parent search): OR across columns cast to text, so numeric keys and labels both match.
  const searchValue = String(search?.value ?? "").trim();
  if (searchValue) {
    const columns = (search?.columns?.length ? search.columns : [...allowedColumns]).slice(0, 20);
    for (const column of columns) if (!allowedColumns.has(column)) throw new Error(`Invalid search column: ${column}`);
    const pattern = `%${searchValue.replace(/[\\%_]/g, char => `\\${char}`)}%`;
    const likes = columns.map(column => {
      const text = type === "mysql" ? `CAST(${quoteIdentifier(type, column)} AS CHAR)` : `CAST(${quoteIdentifier(type, column)} AS TEXT)`;
      return `${text} ${type === "postgresql" ? "ILIKE" : "LIKE"} ${valueRef(pattern)}`;
    });
    if (likes.length) clauses.push(`(${likes.join(" OR ")})`);
  }

  return {
    sql: clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "",
    params,
  };
}

export async function fetchTableInfo(type: string, client: any, database: string, tableSchema: any): Promise<TableInfo> {
  if (type === "postgresql") {
    const result = await client.query(
      `SELECT
        pg_relation_size(format('%I.%I', $1::text, $2::text)::regclass)::bigint AS data_size,
        pg_indexes_size(format('%I.%I', $1::text, $2::text)::regclass)::bigint AS index_size,
        pg_total_relation_size(format('%I.%I', $1::text, $2::text)::regclass)::bigint AS total_size`,
      [tableSchema.table_schema || "public", tableSchema.base_name ?? tableSchema.table_name],
    );
    return {
      dataSize: Number(result.rows[0]?.data_size ?? 0),
      indexSize: Number(result.rows[0]?.index_size ?? 0),
      totalSize: Number(result.rows[0]?.total_size ?? 0),
    };
  }

  if (type === "mysql") {
    const [rows] = await client.execute(
      `SELECT DATA_LENGTH AS data_size, INDEX_LENGTH AS index_size, DATA_LENGTH + INDEX_LENGTH AS total_size
       FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
      [database, tableSchema.table_name],
    );
    const row = rows[0] || {};
    return {
      dataSize: Number(row.data_size ?? 0),
      indexSize: Number(row.index_size ?? 0),
      totalSize: Number(row.total_size ?? 0),
    };
  }

  return { dataSize: null, indexSize: null, totalSize: null };
}

type RecordStatement = { sql: string; params: any[] };

// Runs record mutations atomically so a failure in a later row rolls back earlier rows.
export async function executeInTransaction(type: string, client: any, statements: RecordStatement[]) {
  const run = (statement: RecordStatement) => type === "postgresql"
    ? client.query(statement.sql, statement.params)
    : client.execute(statement.sql, statement.params);
  await client.query(type === "mysql" ? "START TRANSACTION" : "BEGIN");
  try {
    for (const statement of statements) await run(statement);
    await client.query("COMMIT");
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  }
}
