import { describe, expect, it } from 'vitest';
import { COLUMN_HINTS, DBML_ERRORS, describeRelationship, FK_ACTION_HINTS } from './erd-plain-labels';

const orders = { table: 'orders', column: 'user_id' };
const users = { table: 'users', column: 'id' };

describe('ERD-007.2 plain relationship sentences', () => {
  it('describes a one-to-many link with the default actions', () => {
    expect(describeRelationship('1:N', orders, users, 'NO ACTION', 'NO ACTION')).toEqual([
      'Each row in users can have many rows in orders.',
      'A row in users that still has rows in orders cannot be deleted.',
      'Changes to users.id are blocked while rows in orders use it.',
    ]);
  });

  it('follows the chosen delete and update actions', () => {
    const [, deleted, changed] = describeRelationship('1:N', orders, users, 'CASCADE', 'SET NULL');
    expect(deleted).toBe('Deleting a row in users also deletes its rows in orders.');
    expect(changed).toBe('Changing users.id empties orders.user_id.');
    expect(describeRelationship('1:N', orders, users, 'SET DEFAULT', 'CASCADE').slice(1)).toEqual([
      'Deleting a row in users sets orders.user_id back to its default value.',
      'Changing users.id also updates orders.user_id.',
    ]);
  });

  it('changes the first sentence with the cardinality and keeps table names as typed', () => {
    expect(describeRelationship('1:1', orders, users, 'NO ACTION', 'NO ACTION')[0]).toBe('Each row in users has at most one row in orders.');
    expect(describeRelationship('N:M', orders, users, 'NO ACTION', 'NO ACTION')[0]).toMatch(/many rows in orders, and each row in orders to many rows in users/);
    expect(describeRelationship('1:N', { table: 'Pesanan' }, { table: 'Pelanggan' }, 'RESTRICT', 'RESTRICT')[2])
      .toBe('Changes to the key of Pelanggan are blocked while rows in Pesanan use it.');
  });
});

describe('ERD-007.2 plain labels', () => {
  it('has a plain hint for every foreign key action', () => {
    for (const hints of Object.values(FK_ACTION_HINTS)) {
      expect(Object.keys(hints).sort()).toEqual(['CASCADE', 'NO ACTION', 'RESTRICT', 'SET DEFAULT', 'SET NULL']);
      for (const hint of Object.values(hints)) expect(hint).not.toMatch(/\(/);
    }
    expect(FK_ACTION_HINTS.on_delete.CASCADE).toBe('Delete linked rows too');
    expect(COLUMN_HINTS.requiredOn).toContain('NOT NULL');
  });

  it('says what is wrong and how to fix it in DBML errors', () => {
    expect(DBML_ERRORS.missingTable('custmer')).toBe('Table "custmer" does not exist. Check the spelling, or add a Table custmer { ... } block.');
    expect(DBML_ERRORS.missingColumn('usr_id', 'orders')).toMatch(/has no column "usr_id".*add the column to orders/);
    expect(DBML_ERRORS.typeMismatch('orders.user_id', 'varchar', 'users.id', 'int')).toMatch(/same type/);
    expect(DBML_ERRORS.unknownType('strng', 'users', 'name')).toMatch(/Unknown type "strng".*int, varchar or text/);
    expect(DBML_ERRORS.syntax("Expect an opening brace '{'")).toBe("Expect an opening brace '{'. Check this spot for a missing bracket, quote or comma.");
    expect(DBML_ERRORS.syntax('Unexpected token.')).toBe('Unexpected token. Check this spot for a missing bracket, quote or comma.');
  });
});
