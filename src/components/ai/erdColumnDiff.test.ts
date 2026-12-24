import { describe, expect, it } from 'vitest';
import { parseSQLToERD } from '@/lib/sqlParser';
import { diffErdColumns } from './erdColumnDiff';

const lines = (existing: string, generated: string) => (
  diffErdColumns(parseSQLToERD(existing).nodes, parseSQLToERD(generated).nodes)!.diffLines.map(line => (
    line.type === 'header' ? `${line.tableName}${line.isNew ? ' (new)' : ''}` : [
      line.prefix, line.col.name, line.col.type,
      line.col.is_pk && 'PK', line.col.is_nullable && 'NULL', line.col.is_unique && 'UNIQUE', line.col.default_value,
    ].filter(Boolean).join(' ')
  ))
);

describe('Update ERD from an AI schema (BUG-144)', () => {
  it('shows a changed default and unique mark', () => {
    expect(lines(
      "CREATE TABLE users (id INT PRIMARY KEY, email TEXT UNIQUE, status TEXT DEFAULT 'pending', code TEXT);",
      "CREATE TABLE users (id INT PRIMARY KEY, email TEXT, status TEXT DEFAULT 'active', code TEXT, CONSTRAINT uq_code UNIQUE (code));",
    )).toEqual([
      'users',
      '  id INT PK',
      '- email TEXT NULL UNIQUE', '+ email TEXT NULL',
      "- status TEXT NULL 'pending'", "+ status TEXT NULL 'active'",
      '- code TEXT NULL', '+ code TEXT NULL UNIQUE',
    ]);
  });

  it('sees no change in a default of NULL', () => {
    expect(lines('CREATE TABLE a (note TEXT DEFAULT NULL);', 'CREATE TABLE a (note TEXT);')).toEqual(['a', '  note TEXT NULL']);
  });

  it('lists new, removed and unmentioned tables', () => {
    const existing = parseSQLToERD('CREATE TABLE a (id INT, old TEXT); CREATE TABLE b (id INT);').nodes;
    const generated = parseSQLToERD('CREATE TABLE A (id INT); CREATE TABLE c (id INT NOT NULL);').nodes;
    expect(diffErdColumns(existing, generated)).toMatchObject({
      diffLines: [
        { type: 'header', tableName: 'a', isNew: false }, { type: 'normal', col: { name: 'id' } }, { type: 'remove', col: { name: 'old' } },
        { type: 'header', tableName: 'c', isNew: true }, { type: 'add', col: { name: 'id' } },
      ],
      deletedTables: ['b'],
    });
    expect(diffErdColumns(existing, [])).toBeNull();
  });
});
