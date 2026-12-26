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
