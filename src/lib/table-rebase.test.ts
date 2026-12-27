import { describe, expect, it } from 'vitest';
import type { Column, Entity } from '../types';
import { rebaseTable } from './table-rebase';

const column = (id: string, sort_order: number, extra: Partial<Column> = {}): Column =>
  ({ id, name: id, type: 'INT', is_pk: false, is_nullable: true, sort_order, ...extra });
const base: Entity = {
  id: 'users', name: 'users', x: 0, y: 0, color: '#666',
  columns: [column('a', 0), column('b', 1), column('c', 2)],
  indexes: [
    { id: 'i1', entity_id: 'users', name: 'a_b', column_ids: ['a', 'b'] },
    { id: 'i2', entity_id: 'users', name: 'c', column_ids: ['c'] },
  ],
};
/** Another version of a table, with other fields for some of its columns. */
const change = (table: Entity, fields: Partial<Entity>, columns: Record<string, Partial<Column>> = {}): Entity =>
  ({ ...table, columns: table.columns.map(item => ({ ...item, ...columns[item.id] })), ...fields });
const without = (table: Entity, id: string) => table.columns.filter(item => item.id !== id);
const ids = (table: Entity) => table.columns.map(item => item.id);

describe('rebaseTable (BUG-174)', () => {
  it('is the newer version itself when there is no edit, or when it has the edit already', () => {
    const theirs = change(base, { name: 'people' }, { b: { type: 'TEXT' } });

    expect(rebaseTable(base, base, theirs)).toBe(theirs);
    expect(rebaseTable(change(base, {}, { b: { type: 'TEXT' } }), base, theirs)).toBe(theirs);
  });

  it('takes only the edited fields from the older version', () => {
    const mine = change(base, { color: '#f00' }, { a: { name: 'first' }, b: { is_nullable: false } });
    const theirs = change(base, { name: 'people', x: 80 }, { a: { type: 'TEXT' }, c: { name: 'last' } });

    expect(rebaseTable(mine, base, theirs)).toEqual(
      change(base, { name: 'people', x: 80, color: '#f00' }, { a: { name: 'first', type: 'TEXT' }, b: { is_nullable: false }, c: { name: 'last' } }),
    );
  });

  it('takes a field that was emptied', () => {
    const before = change(base, {}, { a: { default_value: '1' } });
    const mine = change(before, {}, { a: { default_value: undefined } });

    expect(rebaseTable(mine, before, change(before, { name: 'people' })).columns[0].default_value).toBeUndefined();
  });

  it('leaves out a column that either version deleted, with its indexes', () => {
    const mine = { ...base, columns: without(base, 'b') };
    const theirs = { ...base, columns: without(base, 'c'), indexes: [base.indexes![0]] };

    const result = rebaseTable(mine, base, theirs);
    expect(ids(result)).toEqual(['a']);
    expect(result.indexes).toEqual([]);
    expect(rebaseTable(change(base, {}, { c: { name: 'typed' } }), base, theirs)).toBe(theirs);
  });

  it('keeps the new columns of both versions', () => {
    const mine = { ...base, columns: [...base.columns, column('mine', 3)] };
    const theirs = { ...base, columns: [...base.columns, column('theirs', 3)] };

    expect(ids(rebaseTable(mine, base, theirs))).toEqual(['a', 'b', 'c', 'theirs', 'mine']);
  });

  it('keeps the order of columns that were moved, and brings back the others in their own place', () => {
    const now = { ...base, columns: without(base, 'b') };
    const moved = { ...now, columns: [column('c', 0), column('a', 1)] };

    expect(ids(rebaseTable(moved, now, change(now, { name: 'people' })))).toEqual(['c', 'a']);
    expect(ids(rebaseTable(now, now, base))).toEqual(['a', 'b', 'c']);
  });

  it('finds a column whose id is a number in one version and text in the other', () => {
    const numbers = { ...base, columns: [{ ...column('7', 0), id: 7 as unknown as string }] };
    const mine = { ...base, columns: [column('7', 0, { name: 'typed' })] };

    const result = rebaseTable(mine, numbers, { ...numbers, name: 'people' });
    expect(result.columns.map(item => item.name)).toEqual(['typed']);
  });
});
