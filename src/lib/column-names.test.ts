import { describe, expect, it, vi } from 'vitest';
import type { Column, Entity } from '../types';
import { newColumnName, takeBackDuplicateNames } from './column-names';

/** A table with these columns: `{ id: name }`. */
const table = (columns: Record<string, string>): Entity => ({
  id: 'users', name: 'users', x: 0, y: 0, color: '#666',
  columns: Object.entries(columns).map(([id, name]): Column => ({ id, name, type: 'INT', is_pk: false, is_nullable: true })),
});
const names = (entity: Entity) => entity.columns.map(({ name }) => name);

describe('newColumnName (BUG-175)', () => {
  it('counts up until no column has the name', () => {
    expect(newColumnName(table({ a: 'email' }).columns)).toBe('new_column');
    expect(newColumnName(table({ a: 'New_Column ' }).columns)).toBe('new_column_1');
    expect(newColumnName(table({ a: 'new_column', b: 'new_column_1', c: 'new_column_3' }).columns)).toBe('new_column_2');
  });
});

describe('takeBackDuplicateNames (BUG-175)', () => {
  const canvas = table({ a: 'email', b: 'status', c: 'nick' });

  it('is the edited table itself when each new name is free', () => {
    const edited = table({ a: 'Email', b: 'state', c: 'nick', d: 'phone' });
    expect(takeBackDuplicateNames(edited, canvas)).toBe(edited);
  });

  it('gives only the renamed column its name on the canvas back, and tells which name was refused', () => {
    const onRefused = vi.fn();
    const edited = table({ a: 'email', b: 'status', c: ' EMAIL ' });
    expect(takeBackDuplicateNames(edited, canvas, onRefused)).toEqual(canvas);
    expect(onRefused.mock.calls).toEqual([['EMAIL']]);
  });

  it('gives a column that is not on the canvas a free name', () => {
    expect(names(takeBackDuplicateNames(table({ a: 'email', d: 'new_column', e: 'email' }), canvas))).toEqual(['email', 'new_column', 'new_column_1']);
  });

  it('also takes a name back that yet another column took in the meantime', () => {
    expect(names(takeBackDuplicateNames(table({ a: 'status', b: 'nick', c: 'nick' }), canvas))).toEqual(['email', 'status', 'nick']);
  });

  it('leaves columns alone that share a name on the canvas already', () => {
    const twice = table({ a: 'email', b: 'email', c: 'nick' });
    const edited = { ...twice, color: '#000' };
    expect(takeBackDuplicateNames(edited, twice)).toBe(edited);
    expect(names(takeBackDuplicateNames(table({ a: 'email', b: 'nick', c: 'nick' }), twice))).toEqual(['email', 'email', 'nick']);
  });
});
