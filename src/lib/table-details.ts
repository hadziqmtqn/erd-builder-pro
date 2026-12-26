import type { Column, Entity } from '../types';

type TableDetails = Pick<Entity, 'constraints' | 'indexes'>;

/**
 * The constraints and indexes that fit these columns. One that uses a deleted column goes as a whole, as with
 * DROP COLUMN in PostgreSQL: on the columns that are left, a unique rule would refuse rows that were valid.
 * Only a primary key stays on the columns that are left, because the canvas still marks them as the key.
 */
export function fitTableDetails({ constraints, indexes }: TableDetails, columns: Column[]): TableDetails {
  const byId = new Map(columns.map(column => [String(column.id), column]));
  const fits = (ids?: string[] | null) => (ids ?? []).every(id => byId.has(String(id)));

  return {
    ...(constraints && {
      constraints: constraints.flatMap(constraint => {
        if (fits(constraint.column_ids)) return [constraint];
        if (constraint.kind !== 'primary_key') return [];
        const key = (constraint.column_ids ?? []).filter(id => byId.get(String(id))?.is_pk);
        return key.length > 0 ? [{ ...constraint, column_ids: key }] : [];
      }),
    }),
    ...(indexes && { indexes: indexes.filter(index => fits(index.column_ids)) }),
  };
}
