/** The names in the `column_name` of an index without a `definition`. */
export function splitIndexColumns(value: string[] | string | null | undefined): string[] {
  return (Array.isArray(value) ? value : String(value || '').split(',')).map(item => String(item).trim()).filter(Boolean);
}

/**
 * The indexes to delete together with a column. MySQL takes the column out of a composite UNIQUE index and keeps the
 * rest, so UNIQUE (email, status) would become the stricter UNIQUE (email). PostgreSQL deletes the whole index itself.
 */
export function uniqueIndexesDroppedWithColumn(dbType: string | null, table: any, columnName: string): string[] {
  if (dbType !== 'mysql') return [];
  return (table?.indexes || [])
    .filter((index: any) => {
      const columns = index.columns ?? splitIndexColumns(index.column_name);
      return index.is_unique && !index.is_primary && columns.length > 1 && columns.includes(columnName);
    })
    .map((index: any) => index.name);
}
/**
 * The columns MySQL leaves in a composite primary key when it removes one of them. MySQL keeps the primary key on the
 * remaining columns, making it stricter; PostgreSQL drops the whole primary key instead.
 */
export function primaryKeyColumnsAfterColumnDelete(dbType: string | null, table: any, columnName: string): string[] {
  if (dbType !== 'mysql') return [];
  const primary = (table?.indexes || []).find((index: any) => index.is_primary);
  if (!primary) return [];
  const columns = splitIndexColumns(primary.columns ?? primary.column_name);
  if (columns.length <= 1 || !columns.includes(columnName)) return [];
  return columns.filter((column: string) => column !== columnName);
}
