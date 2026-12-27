import { describe, expect, it } from 'vitest';
import { csvCell, EXPORT_TIME_ZONE, insertColumns, insertFrame, insertStatement, jsonRow, sqlLiteral } from './db-row-export';

describe('sqlLiteral', () => {
  it('writes each kind of value for its database', () => {
    expect([null, undefined, true, 5, 0.1, "it's", '2026-12-27'].map(value => sqlLiteral('postgresql', value)))
      .toEqual(['NULL', 'NULL', 'TRUE', '5', '0.1', "'it''s'", "'2026-12-27'"]);
    expect(sqlLiteral('sqlite', { number: '9007199254740993' })).toBe('9007199254740993');
    expect(sqlLiteral('mysql', { hex: '00ff275c' })).toBe("X'00ff275c'");
    expect(sqlLiteral('mysql', { hex: '0000', text: 'POINT(1 2)' })).toBe("X'0000'");
    expect(sqlLiteral('postgresql', { array: '{a,"it\'s"}', items: ['a', "it's"] })).toBe(`'{a,"it''s"}'`);
  });

  it('escapes what MySQL reads as an escape, and leaves it alone for the other databases (BUG-164)', () => {
    expect(sqlLiteral('mysql', 'C:\\new')).toBe("'C:\\\\new'");
    expect(sqlLiteral('mysql', "ends with \\")).toBe("'ends with \\\\'");
    expect(sqlLiteral('mysql', { json: '{"path": "C:\\\\new"}' })).toBe(`'{"path": "C:\\\\\\\\new"}'`);
    // The mysql program stops at a NUL and turns a carriage return and line feed into a line feed.
    expect(sqlLiteral('mysql', 'a\0b\r\nc')).toBe("'a\\0b\\r\nc'");
    for (const dbType of ['postgresql', 'sqlite']) expect(sqlLiteral(dbType, 'C:\\new')).toBe("'C:\\new'");
  });
});

describe('insertStatement', () => {
  it('quotes the column names for the database (BUG-164)', () => {
    expect(insertStatement('mysql', '`users`', ['id', 'order'], { id: 1, order: 'a' })).toBe("INSERT INTO `users` (`id`, `order`) VALUES (1, 'a');");
    expect(insertStatement('postgresql', '"users"', ['id', 'a"b'], { id: 1, 'a"b': null })).toBe('INSERT INTO "users" ("id", "a""b") VALUES (1, NULL);');
  });
});

describe('insertColumns', () => {
  const table = { columns: [{ name: 'id', is_generated: true, extra: 'identity' }, { name: 'price' }, { name: 'total', is_generated: true, extra: 'generated' }] };

  it('leaves out generated columns and keeps identity columns, which PostgreSQL also marks as generated', () => {
    expect(insertColumns(table, ['id', 'price', 'total'])).toEqual(['id', 'price']);
  });

  it('leaves out a column that the table does not list, as SQLite does with a generated one', () => {
    expect(insertColumns({ columns: [{ name: 'id' }] }, ['id', 'total'])).toEqual(['id']);
    expect(insertColumns({ columns: [] }, ['id', 'total'])).toEqual(['id', 'total']);
    expect(insertColumns(undefined, ['id'])).toEqual(['id']);
  });
});

describe('insertFrame', () => {
  it('fixes the SQL mode of a MySQL file, and the time zone when it is known in which one the rows were read', () => {
    expect(insertFrame('mysql', EXPORT_TIME_ZONE)).toEqual({
      start: "SET sql_mode='STRICT_ALL_TABLES,NO_AUTO_VALUE_ON_ZERO,ALLOW_INVALID_DATES', time_zone='+00:00';\n",
      end: 'SET time_zone=DEFAULT;\n',
    });
    expect(insertFrame('mysql', null)).toEqual({ start: "SET sql_mode='STRICT_ALL_TABLES,NO_AUTO_VALUE_ON_ZERO,ALLOW_INVALID_DATES';\n", end: '' });
    for (const dbType of ['postgresql', 'sqlite', null]) expect(insertFrame(dbType, EXPORT_TIME_ZONE)).toEqual({ start: '', end: '' });
  });
});

describe('CSV and JSON', () => {
  const row = { id: '9007199254740993', due: '2026-12-27', options: { json: '{"id": 12345678901234567890}' }, tags: { array: '{a,"b,c"}', items: ['a', 'b,c'] }, file: { hex: '00ff' }, spot: { hex: '00', text: 'POINT(1 2)' }, big: { number: '9007199254740993' }, whole: { number: '1.0' }, none: null };

  it('keeps JSON columns and arrays nested in a JSON export, with every digit', () => {
    const text = jsonRow(Object.keys(row), row, '  ');
    expect(text.split('\n')).toEqual([
      '  {', '    "id": "9007199254740993",', '    "due": "2026-12-27",', '    "options": {"id": 12345678901234567890},', '    "tags": ["a","b,c"],',
      '    "file": "0x00ff",', '    "spot": "POINT(1 2)",', '    "big": "9007199254740993",', '    "whole": 1,', '    "none": null', '  }',
    ]);
    expect(jsonRow(['missing'], row, '')).toBe('{}');
  });

  it('writes the same text as the records table into a CSV cell', () => {
    expect(Object.values(row).map(value => csvCell(value, ',', '.'))).toEqual([
      '9007199254740993', '2026-12-27', '"{""id"": 12345678901234567890}"', '"{a,""b,c""}"', '0x00ff', 'POINT(1 2)', '9007199254740993', '1.0', '',
    ]);
    expect([0.5, { number: '1.0' }, 2, '0.5'].map(value => csvCell(value, ';', ','))).toEqual(['0,5', '1,0', '2', '0.5']);
  });
});
