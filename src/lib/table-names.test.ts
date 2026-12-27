import type { Node } from '@xyflow/react';
import { describe, expect, it, vi } from 'vitest';
import type { Entity } from '../types';
import { takeBackDuplicateTableName } from './table-names';

const table = (id: string, name: string): Entity => ({ id, name, x: 0, y: 0, color: '#666', columns: [] });
/** A canvas with these tables: `{ id: name }`. */
const canvas = (tables: Record<string, string>): Node<Entity>[] => Object.entries(tables)
  .map(([id, name]) => ({ id, type: 'entity', position: { x: 0, y: 0 }, data: table(id, name) }));

describe('takeBackDuplicateTableName (BUG-176)', () => {
  const nodes = canvas({ a: 'users', b: 'posts' });

  it('is the edited table itself when no other table has its name', () => {
    for (const name of ['posts', 'Posts', 'articles']) {
      const edited = table('b', name);
      expect(takeBackDuplicateTableName(edited, nodes)).toBe(edited);
    }
  });

  it('gives only the name on the canvas back, and tells which name was refused', () => {
    const onRefused = vi.fn();
    const edited = { ...table('b', ' USERS '), color: '#000' };
    expect(takeBackDuplicateTableName(edited, nodes, onRefused)).toEqual({ ...table('b', 'posts'), color: '#000' });
    expect(onRefused.mock.calls).toEqual([['USERS']]);
  });

  it('leaves tables alone that share a name on the canvas already', () => {
    const twice = canvas({ a: 'users', b: 'users' });
    const edited = { ...table('b', 'users'), color: '#000' };
    expect(takeBackDuplicateTableName(edited, twice)).toBe(edited);
    expect(takeBackDuplicateTableName(table('b', 'Users'), twice).name).toBe('users');
  });

  it('leaves a table alone that is not on the canvas any more', () => {
    const deleted = table('c', 'users');
    expect(takeBackDuplicateTableName(deleted, nodes)).toBe(deleted);
  });
});
