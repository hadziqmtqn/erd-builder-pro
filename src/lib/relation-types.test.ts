import { describe, expect, it } from 'vitest';
import { canRelateTypes } from './relation-types';
import { COLUMN_TYPES } from './utils';

const FAMILIES = [
  ['INT', 'INTEGER', 'BIGINT', 'SMALLINT', 'MEDIUMINT', 'SERIAL', 'BIGSERIAL', 'SMALLSERIAL'],
  ['CHAR', 'VARCHAR', 'TEXT', 'TINYTEXT', 'MEDIUMTEXT', 'LONGTEXT'],
  ['DECIMAL', 'NUMERIC'],
  ['DATETIME', 'TIMESTAMP'],
];

describe('BUG-178 which column types can be linked', () => {
  it('links every type to itself and to the types of its own family, and to nothing else', () => {
    const linked = COLUMN_TYPES.flatMap(left => COLUMN_TYPES.filter(right => canRelateTypes(left, right)).map(right => `${left}-${right}`));
    const expected = COLUMN_TYPES.flatMap(left => COLUMN_TYPES
      .filter(right => left === right || FAMILIES.some(family => family.includes(left) && family.includes(right)))
      .map(right => `${left}-${right}`));

    expect(linked).toEqual(expected);
  });

  it.each([
    ['TINYINT', 'INT'], // DBML and SQL read TINYINT as BOOLEAN.
    ['CHAR(36)', 'UUID'],
    ['TEXT', 'INT'],
    ['ENUM', 'VARCHAR'],
  ])('refuses %s to %s', (left, right) => {
    expect(canRelateTypes(left, right)).toBe(false);
    expect(canRelateTypes(right, left)).toBe(false);
  });

  it('does not look at the length, the precision or the case', () => {
    expect(canRelateTypes('varchar(36)', 'VARCHAR(255)')).toBe(true);
    expect(canRelateTypes('decimal(10, 2)', 'NUMERIC (12,4)')).toBe(true);
    expect(canRelateTypes("ENUM('draft','sent')", "enum('draft')")).toBe(true);
  });

  it('reads the enums of a DBML text as ENUM', () => {
    const enums = new Set(['orders_status', 'items status']);

    expect(canRelateTypes('orders_status', '"items status"', enums)).toBe(true);
    expect(canRelateTypes('Orders_Status', "enum('draft')", enums)).toBe(true);
    expect(canRelateTypes('orders_status', 'varchar', enums)).toBe(false);
    expect(canRelateTypes('orders_status', 'items_status')).toBe(false);
  });
});
