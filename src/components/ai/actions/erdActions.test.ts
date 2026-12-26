import { beforeAll, describe, expect, it } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import type { Entity } from '@/types';
import { dbmlToERD } from '@/lib/dbml-converter';
import { loadDbmlCore } from '@/lib/dbml-core';
import { computeSchemaDiff, relationKey } from '@/lib/schema-diff';
import { parseSQLToERD } from '@/lib/sqlParser';
import { outlineErd } from '@/lib/__tests__/fixtures/erd-outline';
import { applyToErdContent } from './erdActions';

const relations = (nodes: Node<Entity>[], edges: Edge[]) => edges.map(edge => relationKey(edge, nodes)).sort();

const twoTeacherRefsDbml = [
  '```dbml',
  'Table teachers {',
  '  id BIGINT [pk, not null]',
  '}',
  '',
  'Table classes {',
  '  id BIGINT [pk, not null]',
  '  homeroom_teacher_id BIGINT [not null]',
  '  assistant_teacher_id BIGINT',
  '}',
  '',
  'Ref: classes.homeroom_teacher_id > teachers.id',
  'Ref: classes.assistant_teacher_id > teachers.id',
  '```',
].join('\n');

const twoTeacherRefsRelations = [
  'classes.assistant_teacher_id>teachers.id',
  'classes.homeroom_teacher_id>teachers.id',
];

describe('BUG-107 AI Append keeps every relationship between the same two tables', () => {
  beforeAll(async () => { await loadDbmlCore(); }, 60_000);

  it('adds both DBML refs to a canvas that already has tables', () => {
    const canvas = dbmlToERD('Table students {\n  id BIGINT [pk, not null]\n}');
    const result = applyToErdContent(canvas.nodes, canvas.edges, 'erd-generate-sql', twoTeacherRefsDbml);

    expect(result?.edges).toHaveLength(2);
    expect(relations(result!.nodes, result!.edges)).toEqual(twoTeacherRefsRelations);
  });

  it('adds the missing ref when the canvas already has one of the two', () => {
    const canvas = dbmlToERD([
      'Table teachers {\n  id BIGINT [pk, not null]\n}',
      'Table classes {\n  id BIGINT [pk, not null]\n  homeroom_teacher_id BIGINT [not null]\n  assistant_teacher_id BIGINT\n}',
      'Ref: classes.homeroom_teacher_id > teachers.id',
    ].join('\n\n'));
    const result = applyToErdContent(canvas.nodes, canvas.edges, 'erd-generate-sql', twoTeacherRefsDbml);

    expect(result?.edges).toHaveLength(2);
    expect(result!.edges[0]).toBe(canvas.edges[0]);
    expect(relations(result!.nodes, result!.edges)).toEqual(twoTeacherRefsRelations);
  });

  it('does not duplicate refs the canvas already has', () => {
    const canvas = dbmlToERD(twoTeacherRefsDbml.replace(/```(dbml)?/g, ''));
    const result = applyToErdContent(canvas.nodes, canvas.edges, 'erd-generate-sql', twoTeacherRefsDbml);

    expect(result?.edges).toHaveLength(2);
    expect(relations(result!.nodes, result!.edges)).toEqual(twoTeacherRefsRelations);
  });

  it('wires both SQL foreign keys to a table that exists only on the canvas', () => {
    const canvas = dbmlToERD('Table teachers {\n  id BIGINT [pk, not null]\n}');
    const sql = [
      '```sql',
      'CREATE TABLE classes (',
      '  id BIGINT PRIMARY KEY,',
      '  homeroom_teacher_id BIGINT NOT NULL,',
      '  assistant_teacher_id BIGINT,',
      '  FOREIGN KEY (homeroom_teacher_id) REFERENCES teachers(id),',
      '  FOREIGN KEY (assistant_teacher_id) REFERENCES teachers(id)',
      ');',
      '```',
    ].join('\n');
    const result = applyToErdContent(canvas.nodes, canvas.edges, 'erd-generate-sql', sql);

    expect(result?.edges).toHaveLength(2);
    expect(relations(result!.nodes, result!.edges)).toEqual(twoTeacherRefsRelations);
  });
});

describe('BUG-144 AI Append keeps the details of the generated schema', () => {
  beforeAll(async () => { await loadDbmlCore(); }, 60_000);

  const canvas = () => parseSQLToERD(`
    CREATE TABLE users (id BIGINT PRIMARY KEY, email VARCHAR(255) NOT NULL UNIQUE, status VARCHAR(20));
    CREATE INDEX users_status_idx ON users (status);
    CREATE TABLE posts (id BIGINT PRIMARY KEY, user_id BIGINT, FOREIGN KEY (user_id) REFERENCES users (id));`);
  const append = ({ nodes, edges }: ReturnType<typeof canvas>, content: string) => (
    applyToErdContent(nodes, edges, 'erd-generate-sql', content)!
  );

  it('adds defaults, unique, checks, indexes and comments to a table on the canvas', () => {
    const { tables } = outlineErd(append(canvas(), `
      CREATE TABLE users (
        id BIGINT PRIMARY KEY,
        email VARCHAR(255) NOT NULL UNIQUE,
        status VARCHAR(20) DEFAULT 'active',
        CONSTRAINT users_status_check CHECK (status <> '')
      ) COMMENT='Accounts';
      CREATE UNIQUE INDEX users_email_status_idx ON users (email, status);`));

    expect(tables.users.comment).toBe('Accounts');
    expect(tables.users.columns).toMatchObject({ email: { is_unique: true }, status: { default_value: "'active'" } });
    expect(tables.users.constraints).toMatchObject([{ kind: 'check', name: 'users_status_check', expression: "status <> ''" }]);
    expect(tables.users.indexes).toMatchObject([
      { name: 'users_status_idx', columns: ['status'] },
      { name: 'users_email_status_idx', columns: ['email', 'status'], is_unique: true },
    ]);
  });

  it('adds the default and unique mark of ALTER TABLE ADD COLUMN', () => {
    const { tables } = outlineErd(append(canvas(), "ALTER TABLE users ADD COLUMN phone VARCHAR(20) UNIQUE, ADD COLUMN locale VARCHAR(5) NOT NULL DEFAULT 'id';"));
    expect(tables.users.columns).toMatchObject({
      phone: { is_unique: true, max_length: 20, sort_order: 3 },
      locale: { default_value: "'id'", is_nullable: false, sort_order: 4 },
    });
  });

  it('gives a relationship to a table that exists only on the canvas its name and rules', () => {
    const { relations: found } = outlineErd(append(canvas(), `
      CREATE TABLE likes (user_id BIGINT, CONSTRAINT likes_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT);`));
    expect(found[1]).toEqual({ from: 'likes.user_id', to: 'users.id', on_delete: 'cascade', on_update: 'restrict', constraint_name: 'likes_user_fk' });
  });

  it('changes the rules of a relationship on the canvas only when the schema names them', () => {
    const current = canvas();
    const posts = (rules: string) => `CREATE TABLE posts (id BIGINT PRIMARY KEY, user_id BIGINT, FOREIGN KEY (user_id) REFERENCES users (id)${rules});`;
    const ruled = append(current, posts(' ON DELETE CASCADE'));

    expect(ruled.edges).toEqual([{ ...current.edges[0], data: { on_delete: 'cascade', on_update: null, constraint_name: null } }]);
    expect(append(ruled, posts('')).edges[0]).toBe(ruled.edges[0]);
    expect(append(ruled, 'Table users {\n  id bigint [pk]\n}\nTable posts {\n  id bigint [pk]\n  user_id bigint\n}\nRef: posts.user_id > users.id').edges[0]).toBe(ruled.edges[0]);
  });

  it('reports no change for a schema the canvas already has', () => {
    const current = canvas();
    const dbml = `Table users {
      id BIGINT [pk, not null]
      email VARCHAR(255) [not null, unique]
      status VARCHAR(20)
      Indexes {
        (status) [name: "users_status_idx"]
      }
    }`;
    const { nodes, edges } = append(current, dbml);
    expect(computeSchemaDiff(current.nodes, current.edges, nodes, edges).changes).toEqual([]);
  });
});

describe('BUG-171 a column that AI removes takes its indexes and constraints along', () => {
  beforeAll(async () => { await loadDbmlCore(); }, 60_000);

  const canvas = () => {
    const erd = dbmlToERD(`Table users {
      id BIGINT [pk, not null]
      email VARCHAR(255)
      status VARCHAR(20)
      Checks {
        \`email <> ''\` [name: 'email_filled']
      }
      Indexes {
        (email, status) [unique, name: 'users_email_status']
        (status, email) [name: 'users_status_email']
        (email, id) [name: 'users_email_id']
      }
    }`);
    const { data } = erd.nodes[0];
    data.constraints!.push({
      id: 'once', entity_id: data.id, kind: 'unique', name: 'users_status_id', column_ids: ['status', 'id'].map(name => data.columns.find(column => column.name === name)!.id),
    });
    return erd;
  };
  const drop = (table: string, ...columns: string[]) => JSON.stringify({ [table]: { mutations: columns.map(column => ({ type: 'drop_column', column })) } });
  const apply = ({ nodes, edges }: ReturnType<typeof canvas>, actionId: string, content: string) => (
    outlineErd(applyToErdContent(nodes, edges, actionId, content, { selectedNodeId: nodes[0].id, selectedNodeIds: [nodes[0].id] })!).tables
  );

  it.each([
    ['Edit Column drops', 'erd-edit-column', drop('users', 'status')],
    ['Append leaves out of its SQL', 'erd-generate-sql', 'CREATE TABLE users (id BIGINT PRIMARY KEY, email VARCHAR(255), nick VARCHAR(20));'],
    ['Append leaves out of its DBML', 'erd-generate-sql', 'Table users {\n  id BIGINT [pk, not null]\n  email VARCHAR(255)\n}'],
  ])('that AI %s', (_route, actionId, content) => {
    const { users } = apply(canvas(), actionId, content);

    expect(Object.keys(users.columns)).not.toContain('status');
    expect(users.constraints).toEqual([{ kind: 'check', name: 'email_filled', columns: [], expression: "email <> ''" }]);
    expect(users.indexes).toMatchObject([{ name: 'users_email_id', columns: ['email', 'id'] }]);
  });

  it.each([
    ['Edit Column', 'erd-edit-column', drop('seats', 'slot')],
    ['Append', 'erd-generate-sql', 'CREATE TABLE seats (team_id BIGINT, user_id BIGINT, PRIMARY KEY (team_id, user_id));'],
  ])('%s keeps the primary key on the columns that are left', (_route, actionId, content) => {
    const seats = dbmlToERD('Table seats {\n  team_id BIGINT\n  user_id BIGINT\n  slot BIGINT\n  Indexes {\n    (team_id, user_id, slot) [pk, name: "seats_pk"]\n  }\n}');

    expect(apply(seats, actionId, content).seats.constraints).toMatchObject([{ kind: 'primary_key', name: 'seats_pk', columns: ['team_id', 'user_id'] }]);
  });
});
