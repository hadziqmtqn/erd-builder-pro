import { beforeAll, describe, expect, it } from 'vitest';
import type { Column, Entity } from '@/types';
import { dbmlToERD, erdToDBML } from '../dbml-converter';
import { loadDbmlCore } from '../dbml-core';
import {
  generateGoravelMigration, generateLaravelMigration, generateMySQL, generatePostgreSQL, generatePrisma,
} from '../sql-generator';

// The parser is ~15 MB; loading it in parallel test workers can exceed the 10 s hook default.
beforeAll(() => loadDbmlCore(), 60_000);

const exportDBML = (table: Entity) => erdToDBML([{ id: table.id, type: 'entity', position: { x: 0, y: 0 }, data: table }], []);
const EXPORTS: [string, (table: Entity) => string][] = [
  ['PostgreSQL', generatePostgreSQL],
  ['MySQL', generateMySQL],
  ['DBML', exportDBML],
  ['Laravel', generateLaravelMigration],
  ['Prisma', generatePrisma],
  ['Goravel', generateGoravelMigration],
];

const column = (name: string, extra: Partial<Column> = {}): Column => ({ id: `id-${name}`, name, type: 'VARCHAR', is_pk: false, is_nullable: true, ...extra });
const table = (name: string, columns: Column[], details: Pick<Entity, 'constraints' | 'indexes'>): Entity => (
  { id: name, name, x: 0, y: 0, color: '#000', columns, ...details }
);
/** What older versions saved after a column was deleted: the constraints and indexes still have its id. */
const withoutColumn = (from: Entity, name: string): Entity => ({ ...from, columns: from.columns.filter(item => item.name !== name) });

const users = table('users', [column('email'), column('status'), column('nick')], {
  constraints: [
    { id: 'c1', entity_id: 'users', kind: 'unique', name: 'users_nick_status', column_ids: ['id-nick', 'id-status'] },
    { id: 'c2', entity_id: 'users', kind: 'unique', name: 'users_nick_email', column_ids: ['id-nick', 'id-email'] },
  ],
  indexes: [
    { id: 'i1', entity_id: 'users', name: 'users_email_status', column_ids: ['id-email', 'id-status'], is_unique: true },
    { id: 'i2', entity_id: 'users', name: 'users_status_email', column_ids: ['id-status', 'id-email'] },
    { id: 'i3', entity_id: 'users', name: 'users_email_nick', column_ids: ['id-email', 'id-nick'] },
  ],
});

describe.each(EXPORTS)('BUG-171 the %s export of an ERD saved with the id of a deleted column', (_format, write) => {
  it('leaves out a constraint or index that lost a column, and writes the others', () => {
    const complete = table('users', withoutColumn(users, 'status').columns, {
      constraints: [users.constraints![1]],
      indexes: [users.indexes![2]],
    });

    expect(write(users)).not.toBe(write(complete));
    expect(write(withoutColumn(users, 'status'))).toBe(write(complete));
  });

  it('keeps the primary key on the columns that are still marked as the key', () => {
    const key = (...names: string[]) => table('seats', [...names.map(name => column(name, { type: 'BIGINT', is_pk: true, is_nullable: false })), column('note')], {
      constraints: [{ id: 'pk', entity_id: 'seats', kind: 'primary_key', name: 'seats_pk', column_ids: names.map(name => `id-${name}`) }],
      indexes: [],
    });

    expect(write(withoutColumn(key('team_id', 'user_id', 'slot'), 'slot'))).toBe(write(key('team_id', 'user_id')));
    expect(write(withoutColumn(key('team_id', 'user_id'), 'user_id'))).toBe(write(key('team_id')));
  });
});

it('BUG-171 reads the DBML of such an ERD back without a narrower rule', () => {
  const { constraints, indexes } = dbmlToERD(exportDBML(withoutColumn(users, 'status'))).nodes[0].data;

  expect([...constraints!, ...indexes!].map(({ name, column_ids }) => [name, column_ids!.length]))
    .toEqual([['users_nick_email', 2], ['users_email_nick', 2]]);
});
