import { replaceMysqlForeignKey } from "./mysql-foreign-key.js";
import { assertIdentifier, quoteIdentifier, tableSqlFor } from "./record-helpers.js";
import { sqlTextWriter, type SqlTextWriter } from "./sql-literals.js";
import { createIndexSql, type StructureIndexPatch } from "./structure-index.js";
import { splitIndexColumns, uniqueIndexesDroppedWithColumn } from "../../../shared/db-client-indexes.js";
import {
  columnTypeOption,
  MYSQL_COLUMN_TYPES,
  POSTGRES_COLUMN_TYPES,
  supportsColumnLength,
  supportsNumericModifiers,
  supportsTemporalPrecision,
} from "../../../shared/db-column-types.js";

type StructureColumnPatch = {
  name?: string;
  type?: string;
  is_nullable?: boolean;
  column_default?: string | null;
  extra?: string | null;
  comment?: string | null;
  enum_values?: string[];
};

type StructureForeignKeyPatch = {
  enabled?: boolean;
  ref_table?: string;
  ref_column?: string;
  constraint_name?: string | null;
  on_delete?: string | null;
  on_update?: string | null;
};

type StructurePatch = {
  createTable?: {
    name?: string;
    comment?: string | null;
    column?: StructureColumnPatch;
  };
  tableName?: string;
  tableComment?: string | null;
  columnName?: string;
  column?: StructureColumnPatch;
  foreignKey?: StructureForeignKeyPatch;
  indexName?: string;
  index?: StructureIndexPatch;
  checkName?: string;
  check?: { name?: string; expression?: string };
  deleteColumnName?: string;
  deleteIndexName?: string;
  deleteCheckName?: string;
  deleteTables?: string[];
  truncateTables?: string[];
  cloneTable?: { source?: string; target?: string; withData?: boolean };
  ignoreForeignKeys?: boolean;
  cascade?: boolean;
};

const TYPE_RE = /^[A-Za-z][A-Za-z0-9_\s(),.[\]]{0,120}$/;
const EXTRA_RE = /^[A-Za-z0-9_\s(),]*$/;
const DEFAULT_FUNCTIONS = new Set(["CURRENT_TIMESTAMP", "CURRENT_DATE", "CURRENT_TIME", "NULL"]);
const FK_ACTIONS = new Set(["CASCADE", "SET NULL", "SET DEFAULT", "RESTRICT", "NO ACTION"]);
const SQLITE_TYPES = new Set(["integer", "text", "real", "blob", "numeric"]);
const DRIVER_TYPES = {
  mysql: new Set(MYSQL_COLUMN_TYPES.map(value => value.toLowerCase())),
  postgresql: new Set(POSTGRES_COLUMN_TYPES.map(value => value.toLowerCase())),
};
const MYSQL_UNSIGNED_TYPES = new Set(["tinyint", "smallint", "mediumint", "int", "bigint", "decimal", "numeric", "float", "double", "real"]);
const ENUM_VALUE_RE = /^[^'\\\0]{1,255}$/;

function baseColumnType(value: string) {
  return value.toLowerCase().replace(/\(.*/, "").replace(/\s+/g, " ").trim();
}

function assertColumnType(type: string, value: string) {
  if (/^(enum|set)\(/i.test(value)) {
    if (type !== "mysql") throw new Error(`Invalid ${type} column type`);
    parseEnumValues(value).forEach(enumValue => {
      if (!ENUM_VALUE_RE.test(enumValue)) throw new Error("Invalid enum value");
    });
    return;
  }
  if (!TYPE_RE.test(value || "") || /;|--|\/\*/.test(value)) throw new Error("Invalid column type");
  const option = columnTypeOption(type, value);
  const base = option.replace(/\b(?:unsigned|zerofill)\b/gi, "").replace(/\s+/g, " ").trim().toLowerCase();
  if (type === "mysql" && /\b(?:unsigned|zerofill)\b/i.test(option) && !MYSQL_UNSIGNED_TYPES.has(base)) {
    throw new Error("Invalid mysql column type modifier");
  }
  if (type === "mysql" && /^(enum|set)$/i.test(value.trim())) throw new Error("Enum values are required");
  const args = value.match(/\(([^)]*)\)/)?.[1];
  if (args && supportsColumnLength(option)) {
    if (!/^\d+$/.test(args) || Number(args) < 1 || Number(args) > 65535) throw new Error("Invalid column length");
  } else if (args && supportsNumericModifiers(option)) {
    const [precision, scale] = args.split(",").map(item => item.trim());
    if (!/^\d+$/.test(precision) || Number(precision) < 1 || Number(precision) > 1000) throw new Error("Invalid numeric precision");
    if (scale !== undefined && (!/^\d+$/.test(scale) || Number(scale) > Number(precision))) throw new Error("Invalid numeric scale");
  } else if (args && supportsTemporalPrecision(type, option)) {
    if (!/^\d$/.test(args) || Number(args) > 6) throw new Error("Invalid temporal precision");
  } else if (args && base === "bit") {
    if (!/^\d+$/.test(args) || Number(args) < 1 || (type === "mysql" && Number(args) > 64)) throw new Error("Invalid bit length");
  } else if (args) {
    throw new Error("Invalid column type");
  }
  const allowed = type === "sqlite"
    ? SQLITE_TYPES
    : type === "mysql" ? DRIVER_TYPES.mysql : DRIVER_TYPES.postgresql;
  if (!allowed.has(base)) throw new Error(`Invalid ${type} column type`);
}

export function parseEnumValues(value: any) {
  if (Array.isArray(value)) return value.map(String);
  const match = String(value || "").match(/^(?:enum|set)\((.*)\)$/i);
  if (!match) return [];
  return [...match[1].matchAll(/'((?:''|[^'])*)'/g)].map(item => item[1].replace(/''/g, "'"));
}

export function removedEnumValues(column: any, nextValues: any) {
  if (!Array.isArray(nextValues)) return [];
  const next = new Set(nextValues.map(String));
  return parseEnumValues(column?.enum_values).filter(value => !next.has(value));
}

function enumTypeSql(baseType: string, values: string[] | undefined) {
  if (!values || values.length === 0 || !/^(enum|set)\b/i.test(baseType.trim())) return baseType;
  for (const value of values) {
    if (!ENUM_VALUE_RE.test(value)) throw new Error("Invalid enum value");
  }
  const kind = baseType.trim().toLowerCase().startsWith("set") ? "set" : "enum";
  return `${kind}(${values.map(value => `'${value.replace(/'/g, "''")}'`).join(",")})`;
}

function typeWithDefaultModifiers(type: string, value: string) {
  const base = baseColumnType(value);
  if (type === "mysql" && !/\(/.test(value) && (base === "varchar" || base === "varbinary")) {
    return `${value}(255)`;
  }
  return value;
}

function isAutoPrimaryColumn(type: string, columnType: string, extra: any) {
  return type === "mysql"
    ? /\bAUTO_INCREMENT\b/i.test(String(extra || ""))
    : /^(smallserial|serial|bigserial)$/i.test(columnType.trim());
}

/** MySQL takes the default of these types only as an expression, in parentheses. */
const needsMysqlExpression = (columnTypeValue: string) =>
  /^(?:tiny|medium|long)?(?:text|blob)$|^(?:json|geometry|point|linestring|polygon|multipoint|multilinestring|multipolygon|geometrycollection)$/i.test(baseColumnType(columnTypeValue));

/** The clause for a default that the panel left alone, from the `default_sql` that the connector read. */
const keptDefaultSql = (sql: string, columnTypeValue: string) =>
  ` DEFAULT ${needsMysqlExpression(columnTypeValue) && !sql.startsWith("(") ? `(${sql})` : sql}`;

function defaultSql(type: string, value: any, columnTypeValue: string, sqlText: SqlTextWriter) {
  if (value === undefined || value === "") return "";
  if (value === null || String(value).toUpperCase() === "NULL") return " DEFAULT NULL";
  const text = String(value).trim();
  const quoted = text.match(/^'((?:''|[^'])*)'$/);
  if (quoted) {
    const literal = sqlText(quoted[1].replace(/''/g, "'"));
    return ` DEFAULT ${type === "mysql" && needsMysqlExpression(columnTypeValue) ? `(${literal})` : literal}`;
  }
  if (/^-?\d+(\.\d+)?$/.test(text)) return ` DEFAULT ${text}`;
  if (/^(true|false)$/i.test(text)) return ` DEFAULT ${text.toUpperCase()}`;
  const upper = text.toUpperCase();
  const temporalFunction = upper.match(/^(CURRENT_TIMESTAMP|CURRENT_TIME)(?:\(([0-6])\))?$/);
  if (temporalFunction) {
    const precision = type === "mysql"
      ? columnTypeValue.match(/^(?:timestamp|datetime|time)\(([0-6])\)/i)?.[1]
      : temporalFunction[2];
    return ` DEFAULT ${temporalFunction[1]}${precision === undefined ? "" : `(${precision})`}`;
  }
  if (DEFAULT_FUNCTIONS.has(upper)) return ` DEFAULT ${upper}`;
  return ` DEFAULT ${sqlText(text)}`;
}

function commentSql(type: string, value: any, sqlText: SqlTextWriter) {
  if (type !== "mysql" || value === undefined) return "";
  return ` COMMENT ${sqlText(value ?? "")}`;
}

// The value for COMMENT ON (PostgreSQL) or a MySQL table option; an empty comment removes it.
function commentValueSql(type: string, value: any, sqlText: SqlTextWriter) {
  if (value) return sqlText(value);
  return type === "postgresql" ? "NULL" : "''";
}

function assertColumnExtra(type: string, value: any) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (type !== "mysql") return "";
  if (!EXTRA_RE.test(text) || /;|--|\/\*/.test(text)) throw new Error("Invalid column extra");
  return ` ${text}`;
}

function constraintName(table: string, column: string) {
  return `fk_${table}_${column}`.replace(/[^A-Za-z0-9_$]/g, "_").slice(0, 60);
}

function fkAction(value: any) {
  const action = String(value || "NO ACTION").trim().toUpperCase();
  if (!FK_ACTIONS.has(action)) throw new Error("Invalid foreign key action");
  return action;
}

function assertCheckExpression(value: any) {
  const expression = String(value || '').trim();
  if (!expression || expression.length > 2000 || /[\0;]|--|\/\*/.test(expression)) throw new Error('Invalid check expression');
  return expression;
}

// table_name may be a schema-qualified key (see the PostgreSQL connector); SQL needs the bare name.
const baseName = (tableSchema: any) => String(tableSchema.base_name ?? tableSchema.table_name ?? "");

function tableSql(type: string, schema: string | undefined, table: string) {
  return type === "postgresql" && schema
    ? `${quoteIdentifier(type, schema)}.${quoteIdentifier(type, table)}`
    : quoteIdentifier(type, table);
}

function columnType(column: any) {
  return String(column?.full_type === "USER-DEFINED" ? column?.type : column?.full_type || column?.type || "");
}

function ddlColumnType(column: any) {
  const typeName = String(column?.full_type || column?.type || "");
  return column?.max_length && /^(character varying|varchar|character|char)$/i.test(typeName)
    ? `${typeName}(${column.max_length})`
    : typeName;
}

function normalizeType(type: string, value: string) {
  return columnTypeOption(type, value)
    .toLowerCase()
    .replace(/[`"]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^int4$/, "integer")
    .replace(/^int8$/, "bigint")
    .replace(/^int2$/, "smallint")
    .replace(/^serial$/, "integer")
    .replace(/^bigserial$/, "bigint")
    .replace(/^smallserial$/, "smallint")
    .replace(/^character varying/, "varchar")
    .trim();
}

function assertCompatibleType(type: string, sourceType: string, refColumn: any) {
  if (normalizeType(type, sourceType) !== normalizeType(type, columnType(refColumn))) {
    throw new Error("Foreign key column type must match the referenced column type");
  }
}

function assertTableRenameAllowed(currentTable: string, nextTable: string, schema: any[]) {
  if (nextTable === currentTable) return;
  const children = schema
    .filter((table: any) => table.table_name !== currentTable)
    .filter((table: any) => (table.foreign_keys || []).some((fk: any) => fk.ref_table === currentTable))
    .map((table: any) => table.table_name);
  if (children.length > 0) throw new Error(`Table "${currentTable}" is referenced by child table "${children[0]}" and cannot be renamed`);
}

/**
 * The statements for the foreign key of a column. The panel sends the key with every save of its column, so one that did
 * not change is left alone: the database keeps it, also when the column or the table gets another name.
 */
function foreignKeyStatements(
  type: string,
  tableNameSql: string,
  patch: StructureForeignKeyPatch | undefined,
  column: { current: any; defaultName: string; columnSql: string; columnType: string; keepsType: boolean },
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
  if (!unchanged) {
    assertIdentifier(refTable ? baseName(refTable) : next.ref_table, "referenced table");
    assertIdentifier(next.ref_column, "referenced column");
    assertIdentifier(next.constraint_name, "foreign key constraint name");
  }
  const refColumn = refTable?.columns?.find((item: any) => item.name === next.ref_column);
  if (schema.length > 0 && !refColumn) throw new Error("Invalid referenced column");
  if (refColumn) assertCompatibleType(type, column.columnType, refColumn);
  if (unchanged) return [];

  // The panel shows one column. Saving that would replace a key over several columns with a weaker one.
  if (current && tableSchema.foreign_keys.filter((fk: any) => fk.constraint_name === current.constraint_name).length > 1) {
    throw new Error(`Foreign key "${current.constraint_name}" covers several columns and cannot be changed here`);
  }
  const foreignKeySql = `FOREIGN KEY (${column.columnSql}) REFERENCES ${refTable ? tableSqlFor(type, refTable) : quoteIdentifier(type, next.ref_table)} (${quoteIdentifier(type, next.ref_column)}) ON DELETE ${next.on_delete} ON UPDATE ${next.on_update}${current?.deferrable ? ` ${current.deferrable}` : ""}`;
  if (current && type === "mysql") return replaceMysqlForeignKey(tableNameSql, current, next, foreignKeySql, schema);
  // PostgreSQL runs both in one transaction, so the old key is back when it refuses the new one.
  return [...dropSql, `ALTER TABLE ${tableNameSql} ADD CONSTRAINT ${quoteIdentifier(type, next.constraint_name)} ${foreignKeySql}`];
}

function addPostgresEnumValuesStatements(type: string, column: any, values: string[] | undefined) {
  if (type !== "postgresql" || !Array.isArray(values) || values.length === 0 || !Array.isArray(column?.enum_values)) return [];
  const current = new Set(parseEnumValues(column.enum_values));
  const enumType = columnType(column);
  assertIdentifier(enumType, "enum type");
  return values
    .filter(value => !current.has(value))
    .map(value => {
      if (!ENUM_VALUE_RE.test(value)) throw new Error("Invalid enum value");
      return `ALTER TYPE ${quoteIdentifier(type, enumType)} ADD VALUE IF NOT EXISTS '${value.replace(/'/g, "''")}'`;
    });
}

export function buildStructureStatements(type: string, tableSchema: any, patch: StructurePatch, schema: any[] = [], mysqlSqlMode = "") {
  if (type !== "postgresql" && type !== "mysql") throw new Error("Structure editing is only supported for PostgreSQL and MySQL catalogs");
  const sqlText = sqlTextWriter(type, mysqlSqlMode);

  const validTables = (tableNames: string[]) => [...new Set(tableNames.map(String))].map(table => {
    const entry = schema.find((item: any) => item.table_name === table);
    if (!entry) throw new Error(`Invalid table name: ${table}`);
    assertIdentifier(baseName(entry), "table name");
    return entry;
  });

  if (Array.isArray(patch.deleteTables) && patch.deleteTables.length > 0) {
    const tables = validTables(patch.deleteTables);
    const drops = tables.map(table => `DROP TABLE ${tableSqlFor(type, table)}${type === "postgresql" && patch.cascade ? " CASCADE" : ""}`);
    if (type === "mysql" && patch.ignoreForeignKeys) return ["SET FOREIGN_KEY_CHECKS=0", ...drops, "SET FOREIGN_KEY_CHECKS=1"];
    return drops;
  }
  if (Array.isArray(patch.truncateTables) && patch.truncateTables.length > 0) {
    const tables = validTables(patch.truncateTables);
    const truncates = tables.map(table => `TRUNCATE TABLE ${tableSqlFor(type, table)}${type === "postgresql" && patch.cascade ? " CASCADE" : ""}`);
    if (type === "mysql" && patch.ignoreForeignKeys) return ["SET FOREIGN_KEY_CHECKS=0", ...truncates, "SET FOREIGN_KEY_CHECKS=1"];
    return truncates;
  }
  if (patch.cloneTable) {
    const source = String(patch.cloneTable.source || "");
    const target = String(patch.cloneTable.target || "");
    const [sourceTable] = validTables([source]);
    assertIdentifier(target, "table name");
    const targetTable = { ...sourceTable, table_name: target, base_name: target };
    if (schema.some((item: any) => item.table_name === target || (item.table_schema === sourceTable.table_schema && baseName(item) === target))) throw new Error("Table already exists");
    const sourceSql = tableSqlFor(type, sourceTable);
    const targetSql = tableSqlFor(type, targetTable);
    return type === "postgresql"
      ? [`CREATE TABLE ${targetSql} (LIKE ${sourceSql} INCLUDING ALL)`, ...(patch.cloneTable.withData ? [`INSERT INTO ${targetSql} SELECT * FROM ${sourceSql}`] : [])]
      : [`CREATE TABLE ${targetSql} LIKE ${sourceSql}`, ...(patch.cloneTable.withData ? [`INSERT INTO ${targetSql} SELECT * FROM ${sourceSql}`] : [])];
  }

  if (patch.createTable) {
    const tableName = String(patch.createTable.name || "");
    const column = patch.createTable.column || {};
    const columnName = String(column.name || "");
    const rawColumnType = String(column.type || "");
    const columnTypeSql = typeWithDefaultModifiers(type, type === "mysql" ? enumTypeSql(rawColumnType, column.enum_values) : rawColumnType);
    assertIdentifier(tableName, "table name");
    assertIdentifier(columnName, "column name");
    assertColumnType(type, columnTypeSql);
    const nullableClause = column.is_nullable ? "NULL" : "NOT NULL";
    const extraClause = assertColumnExtra(type, column.extra);
    const columnSql = `${quoteIdentifier(type, columnName)} ${columnTypeSql} ${nullableClause}${defaultSql(type, column.column_default, columnTypeSql, sqlText)}${extraClause}${commentSql(type, column.comment, sqlText)}`;
    const primaryKeySql = isAutoPrimaryColumn(type, columnTypeSql, column.extra)
      ? `, PRIMARY KEY (${quoteIdentifier(type, columnName)})`
      : "";
    const statements = [`CREATE TABLE ${quoteIdentifier(type, tableName)} (${columnSql}${primaryKeySql})`];
    if (patch.createTable.comment !== undefined) {
      const tableComment = commentValueSql(type, patch.createTable.comment, sqlText);
      statements.push(type === "postgresql"
        ? `COMMENT ON TABLE ${quoteIdentifier(type, tableName)} IS ${tableComment}`
        : `ALTER TABLE ${quoteIdentifier(type, tableName)} COMMENT = ${tableComment}`);
    }
    if (type === "postgresql" && column.comment !== undefined) {
      statements.push(`COMMENT ON COLUMN ${quoteIdentifier(type, tableName)}.${quoteIdentifier(type, columnName)} IS ${commentValueSql(type, column.comment, sqlText)}`);
    }
    return statements;
  }

  const currentTable = baseName(tableSchema);
  const requestedTable = String(patch.tableName || "");
  const schemaPrefix = `${tableSchema.table_schema}.`;
  const nextTable = !requestedTable || requestedTable === tableSchema.table_name
    ? currentTable
    : requestedTable.startsWith(schemaPrefix) && tableSchema.base_name !== tableSchema.table_name ? requestedTable.slice(schemaPrefix.length) : requestedTable;
  assertIdentifier(currentTable, "table name");
  assertIdentifier(nextTable, "table name");

  const statements: string[] = [];
  const oldTableSql = tableSql(type, tableSchema.table_schema, currentTable);
  const workingTableSql = tableSql(type, tableSchema.table_schema, nextTable);
  if (patch.deleteColumnName) {
    const columnName = String(patch.deleteColumnName);
    assertIdentifier(columnName, "column name");
    if (!(tableSchema.columns || []).some((column: any) => column.name === columnName)) throw new Error("Invalid column name");
    const dropIndexes = uniqueIndexesDroppedWithColumn(type, tableSchema, columnName).map(name => `, DROP INDEX ${quoteIdentifier(type, name)}`);
    return [`ALTER TABLE ${oldTableSql} DROP COLUMN ${quoteIdentifier(type, columnName)}${dropIndexes.join("")}`];
  }
  if (nextTable !== currentTable) {
    assertTableRenameAllowed(String(tableSchema.table_name), nextTable, schema);
    statements.push(type === "postgresql"
      ? `ALTER TABLE ${oldTableSql} RENAME TO ${quoteIdentifier(type, nextTable)}`
      : `RENAME TABLE ${quoteIdentifier(type, currentTable)} TO ${quoteIdentifier(type, nextTable)}`);
  }

  if (patch.tableComment !== undefined) {
    const comment = commentValueSql(type, patch.tableComment, sqlText);
    if (type === "postgresql") statements.push(`COMMENT ON TABLE ${workingTableSql} IS ${comment}`);
    else statements.push(`ALTER TABLE ${workingTableSql} COMMENT = ${comment}`);
  }

  if (!patch.columnName || !patch.column) return statements;
  const isNewColumn = patch.columnName === "__new__";
  const currentColumn = String(patch.columnName);
  const existingColumn = (tableSchema.columns || []).find((column: any) => column.name === currentColumn);
  if (!isNewColumn && !existingColumn) throw new Error("Invalid column name");

  const nextColumn = String(patch.column.name || (isNewColumn ? "" : currentColumn));
  const rawNextType = String(patch.column.type || existingColumn?.full_type || existingColumn?.type || "");
  const nextType = typeWithDefaultModifiers(type, type === "mysql" ? enumTypeSql(rawNextType, patch.column.enum_values) : rawNextType);
  if (!isNewColumn) assertIdentifier(currentColumn, "column name");
  assertIdentifier(nextColumn, "column name");
  const unchangedCustomType = !isNewColumn
    && nextType.toLowerCase().replace(/\s+/g, " ").trim() === columnType(existingColumn).toLowerCase().replace(/\s+/g, " ").trim();
  if (!unchangedCustomType) {
    assertColumnType(type, nextType);
  }

  const currentColumnSql = quoteIdentifier(type, currentColumn);
  const nextColumnSql = quoteIdentifier(type, nextColumn);
  const extraClause = assertColumnExtra(type, patch.column.extra);
  const nullableClause = patch.column.is_nullable ? "NULL" : "NOT NULL";

  statements.push(...addPostgresEnumValuesStatements(type, existingColumn, patch.column.enum_values));

  if (isNewColumn) {
    statements.push(`ALTER TABLE ${workingTableSql} ADD COLUMN ${nextColumnSql} ${nextType} ${nullableClause}${defaultSql(type, patch.column.column_default, nextType, sqlText)}${extraClause}${commentSql(type, patch.column.comment, sqlText)}`);
  } else if (nextColumn !== currentColumn) {
    statements.push(`ALTER TABLE ${workingTableSql} RENAME COLUMN ${currentColumnSql} TO ${nextColumnSql}`);
  }

  if (!isNewColumn && type === "postgresql") {
    // A default that is not in the request stays as it is. PostgreSQL refuses DROP DEFAULT for an identity column, which has no default.
    if (patch.column.column_default !== undefined && existingColumn.column_default !== null) {
      statements.push(`ALTER TABLE ${workingTableSql} ALTER COLUMN ${nextColumnSql} DROP DEFAULT`);
    }
    statements.push(`ALTER TABLE ${workingTableSql} ALTER COLUMN ${nextColumnSql} TYPE ${nextType} USING ${nextColumnSql}::${nextType}`);
    statements.push(`ALTER TABLE ${workingTableSql} ALTER COLUMN ${nextColumnSql} ${patch.column.is_nullable ? "DROP" : "SET"} NOT NULL`);
    const defaultClause = defaultSql(type, patch.column.column_default, nextType, sqlText).trim();
    if (defaultClause) statements.push(`ALTER TABLE ${workingTableSql} ALTER COLUMN ${nextColumnSql} SET ${defaultClause}`);
  } else if (!isNewColumn) {
    const defaultClause = patch.column.column_default === undefined && existingColumn.default_sql
      ? keptDefaultSql(existingColumn.default_sql, nextType)
      : defaultSql(type, patch.column.column_default, nextType, sqlText);
    statements.push(`ALTER TABLE ${workingTableSql} MODIFY COLUMN ${nextColumnSql} ${nextType} ${nullableClause}${defaultClause}${extraClause}${commentSql(type, patch.column.comment, sqlText)}`);
  }
  if (type === "postgresql" && patch.column.comment !== undefined) {
    statements.push(`COMMENT ON COLUMN ${workingTableSql}.${nextColumnSql} IS ${commentValueSql(type, patch.column.comment, sqlText)}`);
  }

  statements.push(...foreignKeyStatements(type, workingTableSql, patch.foreignKey, {
    current: isNewColumn ? undefined : (tableSchema.foreign_keys || []).find((fk: any) => fk.column === currentColumn && fk.constraint_name),
    defaultName: constraintName(nextTable, nextColumn),
    columnSql: nextColumnSql,
    columnType: nextType,
    keepsType: !isNewColumn && normalizeType(type, nextType) === normalizeType(type, columnType(existingColumn)),
  }, tableSchema, schema));

  return statements;
}

export function buildConstraintStatements(type: string, tableSchema: any, patch: StructurePatch) {
  if (type !== "postgresql" && type !== "mysql") throw new Error("Check constraint editing is only supported for PostgreSQL and MySQL catalogs");
  const tableName = baseName(tableSchema);
  assertIdentifier(tableName, "table name");
  const tableNameSql = tableSql(type, tableSchema.table_schema, tableName);
  if (patch.deleteCheckName) {
    const name = String(patch.deleteCheckName);
    assertIdentifier(name, "check constraint name");
    if (!(tableSchema.checks || []).some((check: any) => check.name === name)) throw new Error("Invalid check constraint name");
    return [type === "postgresql"
      ? `ALTER TABLE ${tableNameSql} DROP CONSTRAINT IF EXISTS ${quoteIdentifier(type, name)}`
      : `ALTER TABLE ${tableNameSql} DROP CHECK ${quoteIdentifier(type, name)}`];
  }
  if (!patch.check) return [];
  const name = String(patch.check.name || "");
  assertIdentifier(name, "check constraint name");
  const expression = assertCheckExpression(patch.check.expression);
  const currentName = patch.checkName && patch.checkName !== "__new__" ? String(patch.checkName) : "";
  if (currentName) {
    assertIdentifier(currentName, "check constraint name");
    if (!(tableSchema.checks || []).some((check: any) => check.name === currentName)) throw new Error("Invalid check constraint name");
  }
  if ((tableSchema.checks || []).some((check: any) => check.name === name && check.name !== currentName)) throw new Error("Duplicate check constraint name");
  const addCheck = `ADD CONSTRAINT ${quoteIdentifier(type, name)} CHECK (${expression})`;
  if (!currentName) return [`ALTER TABLE ${tableNameSql} ${addCheck}`];
  // MySQL commits every statement on its own: a check dropped in an earlier one is lost when the new check is refused.
  return type === "postgresql"
    ? [`ALTER TABLE ${tableNameSql} DROP CONSTRAINT IF EXISTS ${quoteIdentifier(type, currentName)}`, `ALTER TABLE ${tableNameSql} ${addCheck}`]
    : [`ALTER TABLE ${tableNameSql} DROP CHECK ${quoteIdentifier(type, currentName)}, ${addCheck}`];
}

export function buildCreateTableSql(type: string, tableSchema: any) {
  const tableName = baseName(tableSchema);
  assertIdentifier(tableName, "table name");
  const sqlText = sqlTextWriter(type);
  const lines = (tableSchema.columns || []).map((column: any) => {
    const name = quoteIdentifier(type, column.name);
    const typeName = ddlColumnType(column);
    const nullable = column.is_nullable ? "" : " NOT NULL";
    const defaultValue = column.default_sql ? ` DEFAULT ${column.default_sql}` : defaultSql(type, column.column_default, typeName, sqlText);
    return `  ${name} ${typeName}${nullable}${defaultValue}${commentSql(type, column.comment, sqlText)}`;
  });
  const tableIndexes: any[] = tableSchema.indexes || [];
  const pkColumns = (tableSchema.columns || []).filter((column: any) => column.is_pk).map((column: any) => quoteIdentifier(type, column.name));
  if (pkColumns.length && !tableIndexes.some(index => index.is_primary && index.definition)) lines.push(`  PRIMARY KEY (${pkColumns.join(", ")})`);
  for (const check of tableSchema.checks || []) {
    const expression = assertCheckExpression(check.expression);
    const name = check.name ? `CONSTRAINT ${quoteIdentifier(type, check.name)} ` : "";
    if (check.name) assertIdentifier(check.name, "check constraint name");
    lines.push(`  ${name}CHECK (${expression})`);
  }
  if (type === "mysql") {
    for (const index of tableIndexes) {
      if (index.is_primary || index.definition) continue;
      const columns = splitIndexColumns(index.column_name).map(column => quoteIdentifier(type, column)).join(", ");
      if (columns) lines.push(`  ${index.is_unique ? "UNIQUE " : ""}KEY ${quoteIdentifier(type, index.name)} (${columns})`);
    }
  }
  const tableComment = tableSchema.comment && type === "mysql"
    ? ` COMMENT = ${sqlText(tableSchema.comment)}`
    : "";
  const createTable = `CREATE TABLE ${tableSql(type, tableSchema.table_schema, tableName)} (\n${lines.join(",\n")}\n)${tableComment};`;
  const indexes = tableIndexes
    .filter(index => index.definition || (type === "postgresql" && !index.is_primary))
    .map(index => `${index.definition ?? createIndexSql(type, tableSqlFor(type, tableSchema), index.name, splitIndexColumns(index.column_name), index)};`);
  const comment = tableSchema.comment && type === "postgresql"
    ? `COMMENT ON TABLE ${tableSql(type, tableSchema.table_schema, tableName)} IS ${sqlText(tableSchema.comment)};`
    : "";
  return [createTable, ...indexes, comment].filter(Boolean).join("\n\n");
}
