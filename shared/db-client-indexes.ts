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
