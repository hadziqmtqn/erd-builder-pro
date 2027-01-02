import { describe, expect, it } from 'vitest';
import { sortColumnTypes, typeLabel, typeName } from './column-type-names';
import { COLUMN_TYPES } from './utils';

describe('names of column types', () => {
  it('says in words what a type holds, and keeps the name of a type that has no words', () => {
    expect(['VARCHAR', 'bigint', 'decimal(12,2)', 'MACADDR'].map(typeName)).toEqual(['Short text', 'Large number', 'Decimal', 'MACADDR']);
  });

  it('lists the common types first and every type once', () => {
    const sorted = sortColumnTypes(COLUMN_TYPES);
    expect(sorted.slice(0, 5)).toEqual(['VARCHAR', 'TEXT', 'INT', 'BIGINT', 'DECIMAL']);
    expect(sorted.slice(11, 14)).toEqual(['BIGSERIAL', 'BINARY', 'BIT']);
    expect([...sorted].sort()).toEqual([...COLUMN_TYPES].sort());
  });

  it('writes the type of a column with its length or precision', () => {
    expect(typeLabel({ type: 'VARCHAR', max_length: 20 })).toBe('varchar(20)');
    expect(typeLabel({ type: 'DECIMAL', numeric_precision: 12, numeric_scale: 2 })).toBe('decimal(12,2)');
  });
});
