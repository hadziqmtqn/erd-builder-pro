import { describe, expect, it } from 'vitest';
import type { Column, TableConstraint, TableIndex } from '../types';
import { fitTableDetails } from './table-details';

const column = (id: string, is_pk = false): Column => ({ id, name: id, type: 'INT', is_pk, is_nullable: !is_pk });
const rule = (kind: TableConstraint['kind'], ...column_ids: string[]): TableConstraint => ({ id: `${kind}:${column_ids}`, entity_id: 't', kind, column_ids });
const index = (...column_ids: string[]): TableIndex => ({ id: `index:${column_ids}`, entity_id: 't', name: column_ids.join('_'), column_ids });

describe('fitTableDetails (BUG-171)', () => {
  it('changes nothing while the table has every column', () => {
    const constraints = [rule('primary_key', 'a', 'b'), rule('unique', 'b', 'c')];
    const indexes = [index('c', 'a'), index('b')];

    expect(fitTableDetails({ constraints, indexes }, ['a', 'b', 'c'].map(id => column(id)))).toEqual({ constraints, indexes });
  });

  it('leaves out what uses a deleted column, whatever its place', () => {
    const constraints = [rule('unique', 'a', 'gone'), rule('unique', 'gone'), rule('check', 'gone'), rule('unique', 'a', 'b')];
    const indexes = [index('gone', 'a'), index('a', 'gone', 'b'), index('gone'), index('b', 'a')];

    expect(fitTableDetails({ constraints, indexes }, [column('a'), column('b')])).toEqual({ constraints: [constraints[3]], indexes: [indexes[3]] });
  });

  it('keeps a check that only names the deleted column in its text', () => {
    const constraints = [{ ...rule('check'), expression: 'gone > 0' }, { id: 'old', entity_id: 't', kind: 'check' as const, expression: 'gone > 1' }];

    expect(fitTableDetails({ constraints }, [column('a')])).toEqual({ constraints });
  });

  it.each([
    ['stays on the columns still marked as the key', [column('a', true), column('b', true), column('c')], ['a', 'b']],
    ['does not move to a column that is no key', [column('a', true), column('b'), column('c')], ['a']],
    ['goes when none of its columns is a key', [column('a'), column('b'), column('c')], undefined],
    ['goes with its last column', [column('c')], undefined],
  ])('a primary key %s', (_what, columns, key) => {
    const { constraints } = fitTableDetails({ constraints: [rule('primary_key', 'a', 'gone', 'b')] }, columns);

    expect(constraints!.map(item => item.column_ids)).toEqual(key ? [key] : []);
  });

  it('adds no lists to a table without them', () => {
    expect(fitTableDetails({}, [column('a')])).toEqual({});
    expect(fitTableDetails({}, [column('a')])).not.toHaveProperty('constraints');
  });
});
