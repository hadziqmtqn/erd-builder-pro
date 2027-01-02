import type { Column } from '../types';

export interface CommonDefault { label: string; value: string | null }

const DATES: Record<string, CommonDefault> = {
  DATE: { label: 'Today', value: 'CURRENT_DATE' },
  TIME: { label: 'Current time', value: 'CURRENT_TIME' },
  TIMETZ: { label: 'Current time', value: 'CURRENT_TIME' },
  DATETIME: { label: 'Current time', value: 'CURRENT_TIMESTAMP' },
  TIMESTAMP: { label: 'Current time', value: 'CURRENT_TIMESTAMP' },
  TIMESTAMPTZ: { label: 'Current time', value: 'CURRENT_TIMESTAMP' },
};
const WHOLE_NUMBERS = /^(tiny|small|medium|big)?int(eger)?$/i;
const NUMBERS = /^((tiny|small|medium|big)?int(eger)?|decimal|numeric|float|double|real|money)$/i;
const AUTOMATIC = /^(small|big)?serial$/i;

/** The database numbers the rows of this column itself, so it has no default value of its own. */
export const isNumberedByDatabase = (column: Pick<Column, 'type' | 'is_pk'>): boolean =>
  AUTOMATIC.test(column.type) || (Boolean(column.is_pk) && WHOLE_NUMBERS.test(column.type));

/** The default values that fit this column. `isForeignKey`: a row 0 to point to never exists. */
export function commonDefaults(column: Pick<Column, 'type' | 'is_pk' | 'is_nullable'>, isForeignKey: boolean): CommonDefault[] {
  if (isNumberedByDatabase(column)) return [];
  const type = column.type.toUpperCase();
  return [
    // A nullable column without a default has NULL (`updateColumn`), so "None" would be the same choice again.
    column.is_nullable ? { label: 'Empty', value: 'NULL' } : { label: 'None', value: null },
    ...(DATES[type] ? [DATES[type]] : []),
    ...(type === 'BOOLEAN' ? [{ label: 'True', value: 'TRUE' }, { label: 'False', value: 'FALSE' }] : []),
    ...(NUMBERS.test(type) && !isForeignKey ? [{ label: '0', value: '0' }, { label: '1', value: '1' }] : []),
  ];
}
