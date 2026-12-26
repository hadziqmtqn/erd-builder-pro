import { sqlTextWriter } from "../../routes/connections/sql-literals.js";
import { mysqlExpressionSql, mysqlTextOf } from "./mysql-expression.js";

type MysqlColumn = { type: string; column_default: string | null; extra: string | null };

/**
 * Reads the default of a column that MySQL returns from information_schema: `column_default` becomes the value to show
 * and `default_sql` the SQL that gives the column the same default again. MySQL marks an expression, which every default
 * of a TEXT column is, with DEFAULT_GENERATED in EXTRA. That word is no SQL, so it is taken out: MySQL refuses it.
 *
 * CURRENT_TIMESTAMP gets no `default_sql`, because its precision has to follow the type that the column is saved with.
 */
export function readMysqlDefault<Column extends MysqlColumn>(column: Column, sqlMode: string) {
  const value = column.column_default;
  const isExpression = /\bDEFAULT_GENERATED\b/i.test(column.extra ?? "");
  const extra = (column.extra ?? "").replace(/\bDEFAULT_GENERATED\b/i, "").trim();
  if (value == null || (isExpression && /^CURRENT_TIMESTAMP\b/i.test(value))) return { ...column, extra };
  if (isExpression) {
    const shown = mysqlTextOf(mysqlExpressionSql(value, "")) ?? mysqlExpressionSql(value, sqlMode);
    return { ...column, extra, column_default: shown, default_sql: `(${mysqlExpressionSql(value, sqlMode)})` };
  }
  // MySQL returns these as b'101' and 0x6162, which are SQL already.
  const isBytes = /^(?:bit|binary|varbinary)$/i.test(column.type) && value !== "";
  return { ...column, extra, default_sql: isBytes ? value : sqlTextWriter("mysql", sqlMode)(value) };
}
