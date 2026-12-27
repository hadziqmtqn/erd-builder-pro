import { describe, expect, it } from 'vitest';
import { createColumnHelpers, DEFAULT_VALUE, draftValue, formatRawCellValue, isDefaultValue, loadColumnWidths, quoteTableName, replaceDatePart, replaceTimePart, saveColumnWidths, sqlExportFrame, submitValue } from './data-viewer-utils';

const helpers = createColumnHelpers(new Map<string, any>([
  ['id', { type: 'bigint' }],
  ['amount', { type: 'decimal' }],
  ['ratio', { type: 'double precision' }],
  ['flag', { type: 'tinyint', full_type: 'tinyint(1)' }],
]));

describe('submitValue numeric precision', () => {
  it('keeps BIGINT and DECIMAL text exact through draft and submit', () => {
    expect(submitValue('id', draftValue('id', '9007199254740993', helpers), helpers)).toBe('9007199254740993');
    expect(submitValue('amount', draftValue('amount', '1234567890123456.78', helpers), helpers)).toBe('1234567890123456.78');
    expect(submitValue('id', ' 42 ', helpers)).toBe('42');
  });

  it('keeps floats numeric and preserves empty, NULL and boolean handling', () => {
    expect(submitValue('ratio', '0.5', helpers)).toBe(0.5);
    expect(submitValue('id', '', helpers)).toBe('');
    expect(submitValue('flag', '1', helpers)).toBe(1);
    expect(submitValue('flag', '', helpers)).toBeNull();
    expect(submitValue('ratio', 'NaN', helpers)).toBe('NaN');
  });
});

describe('BUG-193 values as the database holds them', () => {
  const columns = createColumnHelpers(new Map<string, any>([
    ['due', { type: 'date' }],
    ['seen', { type: 'timestamp with time zone' }],
    ['options', { type: 'jsonb' }],
    ['file', { type: 'varbinary' }],
  ]));

  it('opens and saves a date with time without losing its microseconds or time zone', () => {
    const seen = '2026-12-27 07:00:00.123456+07';
    expect(draftValue('seen', seen, columns)).toBe(seen);
    expect(submitValue('seen', seen.replace('00.1', '30.1'), columns)).toBe('2026-12-27 07:00:30.123456+07');
    expect(submitValue('seen', '2026-12-27T07:00:00', columns)).toBe('2026-12-27 07:00:00');
    for (const day of ['2026-12-27', 'infinity', '0044-03-15 BC']) expect(submitValue('due', draftValue('due', day, columns), columns)).toBe(day);
  });

  it('sends JSON as the text that the user sees, so a large number keeps its digits', () => {
    const options = '{"id": 12345678901234567890}';
    expect(draftValue('options', { json: options }, columns)).toBe(options);
    expect(submitValue('options', options, columns)).toBe(options);
  });

  it('shows bytes as hexadecimal and sends them back as bytes', () => {
    expect(formatRawCellValue({ hex: '00ff' })).toBe('0x00ff');
    expect(submitValue('file', draftValue('file', { hex: '00ff' }, columns), columns)).toEqual({ hex: '00ff' });
    expect(submitValue('file', '0x0', columns)).toBe('0x0');
    expect(submitValue('file', 'text', columns)).toBe('text');
  });

  it('changes only the date or only the time, and keeps what the two fields do not show', () => {
    expect(replaceDatePart('2026-12-27 07:00:00.123456+07', '2027-01-02')).toBe('2027-01-02 07:00:00.123456+07');
    expect(replaceDatePart('', '2027-01-02')).toBe('2027-01-02 00:00:00');
    expect(replaceDatePart('0044-03-15 07:00:00 BC', '2027-01-02')).toBe('2027-01-02 07:00:00');
    expect(replaceTimePart('0044-03-15 07:00:00 BC', '08:15:00', '2027-01-02')).toBe('0044-03-15 08:15:00 BC');
    expect(replaceTimePart('2026-12-27 07:00:00.123456+07', '08:15:00', '2027-01-02')).toBe('2026-12-27 08:15:00.123456+07');
    expect(replaceTimePart('', '08:15:00', '2027-01-02')).toBe('2027-01-02 08:15:00');
  });
});

describe('quoteTableName', () => {
  it('quotes schema and name separately only for schema-qualified keys', () => {
    expect(quoteTableName('postgresql', { table_name: 'tenant.users', table_schema: 'tenant', base_name: 'users' })).toBe('"tenant"."users"');
    expect(quoteTableName('postgresql', { table_name: 'users', table_schema: 'public', base_name: 'users' })).toBe('"users"');
    expect(quoteTableName('mysql', { table_name: 'users', table_schema: 'app' })).toBe('`users`');
  });
});

describe('sqlExportFrame', () => {
  it('turns foreign key checks off for a MySQL file, whose tables can come before the ones they point to', () => {
    const { start, end } = sqlExportFrame('mysql');
    expect(`${start}CREATE TABLE \`orders\` (\`id\` int);\n${end}`.split('\n')).toEqual([
      'SET FOREIGN_KEY_CHECKS=0;', '', 'CREATE TABLE `orders` (`id` int);', '', 'SET FOREIGN_KEY_CHECKS=1;', '',
    ]);
  });

  it('adds nothing for the other databases', () => {
    for (const dbType of ['postgresql', 'sqlite', null]) expect(sqlExportFrame(dbType)).toEqual({ start: '', end: '' });
  });
});

describe('draft cell kinds', () => {
  it('keeps NULL, empty text and the DEFAULT marker apart', () => {
    expect(isDefaultValue(DEFAULT_VALUE)).toBe(true);
    for (const other of [null, '', 'DEFAULT', "'none'::text", { sqlDefault: true }]) expect(isDefaultValue(other)).toBe(false);
    expect(submitValue('name', '', helpers)).toBe('');
    expect(draftValue('name', null, helpers)).toBe('');
  });
});

describe('column width persistence', () => {
  const memory = () => {
    const data = new Map<string, string>();
    return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value) };
  };

  it('round-trips widths per connection', () => {
    const storage = memory();
    saveColumnWidths(1, { users: { id: 80 } }, storage);
    expect(loadColumnWidths(1, storage)).toEqual({ users: { id: 80 } });
    expect(loadColumnWidths(2, storage)).toEqual({});
  });

  it('ignores corrupt, tampered or unavailable storage', () => {
    const storage = memory();
    storage.setItem('erd-db-column-widths:1', '{bad json');
    expect(loadColumnWidths(1, storage)).toEqual({});
    storage.setItem('erd-db-column-widths:1', JSON.stringify({ users: { id: 'wide', name: 120 }, orders: 5, list: [] }));
    expect(loadColumnWidths(1, storage)).toEqual({ users: { name: 120 }, list: {} });
    expect(loadColumnWidths(1, undefined)).toEqual({});
    expect(() => saveColumnWidths(1, {}, { setItem: () => { throw new Error('quota'); } })).not.toThrow();
  });
});
