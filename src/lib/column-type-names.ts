import type { Column } from '../types';
import { formatColumnType } from './column-metadata.js';

/** What a type holds, in words. A type without an entry here is shown by its own name. */
const TYPE_NAMES: Record<string, string> = {
  VARCHAR: 'Short text', TEXT: 'Long text', CHAR: 'Fixed-length text',
  INT: 'Whole number', INTEGER: 'Whole number', BIGINT: 'Large number', SMALLINT: 'Small number',
  DECIMAL: 'Decimal', NUMERIC: 'Decimal', FLOAT: 'Approximate decimal',
  BOOLEAN: 'True or false',
  DATE: 'Date', TIME: 'Time', DATETIME: 'Date and time', TIMESTAMP: 'Date and time',
  UUID: 'UUID', JSON: 'JSON', ENUM: 'One of a list', BLOB: 'File content',
};
/** The types that most columns have come first in the list, in this order. */
const COMMON_TYPES = ['VARCHAR', 'TEXT', 'INT', 'BIGINT', 'DECIMAL', 'BOOLEAN', 'DATE', 'TIMESTAMP', 'UUID', 'JSON', 'ENUM'];

const baseType = (type: string) => type.trim().toUpperCase().replace(/\(.*$/, '').trim();

export const typeName = (type: string): string => TYPE_NAMES[baseType(type)] ?? type.toUpperCase();

/** `types` with the common ones first and the others by name. */
export function sortColumnTypes(types: readonly string[]): string[] {
  const rank = (type: string) => (COMMON_TYPES.indexOf(type) + COMMON_TYPES.length + 1) % (COMMON_TYPES.length + 1);
  return [...types].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** The type of a column as it is written next to its name, such as `varchar(20)`. */
export const typeLabel = (column: Pick<Column, 'type' | 'max_length' | 'numeric_precision' | 'numeric_scale'>): string =>
  formatColumnType(column.type, column.max_length, column.numeric_precision, column.numeric_scale).toLowerCase();
