import { beforeAll, describe, expect, it } from 'vitest';
import type { Edge } from '@xyflow/react';
import { applyDBMLMetadata, erdToDBML } from '../dbml-converter';
import { loadDbmlCore } from '../dbml-core';
import { addSQLTables, importSQLTables, mergeSQLTables, type ErdCanvas } from '../sql-import-merge';
import { parseSQLToERD } from '../sqlParser';
import { outlineErd } from './fixtures/erd-outline';

const EMPTY: ErdCanvas = { nodes: [], edges: [] };

const canvasSql = `
CREATE TABLE users (
  id BIGINT PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  status VARCHAR(20) DEFAULT 'pending',
  nickname VARCHAR(50),
  score INT,
  CONSTRAINT score_check CHECK (score >= 0)
);
CREATE INDEX status_idx ON users (status);
CREATE INDEX score_idx ON users (score);
CREATE TABLE posts (
  id BIGINT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE
);`;

/** The canvas of `sql` after an import of `next`, with what the review shows for it. */
function reimport(sql: string, next: string) {
  const canvas = addSQLTables(EMPTY, parseSQLToERD(sql));
  const merged = mergeSQLTables(canvas, parseSQLToERD(next));
  return { canvas, merged, ...outlineErd(merged) };
}

describe('review of an SQL import (BUG-144)', () => {
  it('shows nothing when the SQL matches the canvas', () => {
    const { canvas, merged } = reimport(canvasSql, canvasSql);
    expect(merged.updated).toEqual([]);
    expect(merged.added).toEqual([]);
    expect(merged.nodes).toEqual(canvas.nodes);
    expect(merged.edges).toEqual(canvas.edges);
  });

  it('shows and applies a changed default and unique flag', () => {
    const { canvas, merged, tables } = reimport(canvasSql, `
      CREATE TABLE users (
        id BIGINT PRIMARY KEY,
        email VARCHAR(255) NOT NULL,
        status VARCHAR(20) DEFAULT 'active',
        nickname VARCHAR(50) UNIQUE,
        joined_at TIMESTAMP DEFAULT now()
      );`);
    expect(merged.updated).toEqual([{
      name: 'users',
      changes: [
        { name: 'email', before: 'VARCHAR(255) NOT NULL UNIQUE', after: 'VARCHAR(255) NOT NULL' },
        { name: 'status', before: "VARCHAR(20) NULL DEFAULT 'pending'", after: "VARCHAR(20) NULL DEFAULT 'active'" },
        { name: 'nickname', before: 'VARCHAR(50) NULL', after: 'VARCHAR(50) NULL UNIQUE' },
        { name: 'joined_at', after: 'TIMESTAMP NULL DEFAULT now()' },
      ],
    }]);
    expect(tables.users.columns).toMatchObject({
      email: { is_unique: false },
      status: { default_value: "'active'" },
      nickname: { is_unique: true },
      score: { type: 'INT' },
      joined_at: { default_value: 'now()', sort_order: 5 },
    });
    const ids = (nodes: typeof merged.nodes) => nodes[0].data.columns.slice(0, 5).map(column => column.id);
    expect(ids(merged.nodes)).toEqual(ids(canvas.nodes));
    expect(merged.nodes[0].id).toBe(canvas.nodes[0].id);
  });

  it('shows the length, the comment and the values of an ENUM', () => {
    const { merged } = reimport(
      "CREATE TABLE a (name VARCHAR(20), price DECIMAL(8,2), mood ENUM('ok','bad'), note TEXT COMMENT 'Old');",
      "CREATE TABLE a (name VARCHAR(40), price DECIMAL(10,2), mood ENUM('ok','bad','new'), note TEXT COMMENT 'New');",
    );
    expect(merged.updated[0].changes).toEqual([
      { name: 'name', before: 'VARCHAR(20) NULL', after: 'VARCHAR(40) NULL' },
      { name: 'price', before: 'DECIMAL(8,2) NULL', after: 'DECIMAL(10,2) NULL' },
      { name: 'mood', before: "ENUM('ok', 'bad') NULL", after: "ENUM('ok', 'bad', 'new') NULL" },
      { name: 'note', before: "TEXT NULL COMMENT 'Old'", after: "TEXT NULL COMMENT 'New'" },
    ]);
    expect(merged.nodes[0].data.columns[2].enum_values).toBe('ok, bad, new');
  });

  it('adds indexes and checks, replaces one with the same name, and never deletes', () => {
    const { canvas, merged, tables } = reimport(canvasSql, `
      CREATE TABLE users (id BIGINT PRIMARY KEY, status VARCHAR(20) DEFAULT 'pending', score INT, CONSTRAINT SCORE_CHECK CHECK (score > 10), CHECK (id > 0));
      CREATE UNIQUE INDEX STATUS_IDX ON users (status, score);
      CREATE INDEX id_hash ON users USING hash (id);
      COMMENT ON TABLE users IS 'Accounts';`);
    expect(merged.updated).toEqual([{
      name: 'users',
      changes: [
        { name: 'score_check', before: 'CHECK (score >= 0)', after: 'CHECK (score > 10)' },
        { name: 'Check', after: 'CHECK (id > 0)' },
        { name: 'status_idx', before: 'INDEX (status)', after: 'UNIQUE INDEX (status, score)' },
        { name: 'id_hash', after: 'INDEX (id) USING HASH' },
        { name: 'Table comment', after: 'Accounts' },
      ],
    }]);
    expect(tables.users).toMatchObject({
      comment: 'Accounts',
      constraints: [{ name: 'score_check', expression: 'score > 10' }, { name: null, expression: 'id > 0' }],
      indexes: [
        { name: 'status_idx', columns: ['status', 'score'], is_unique: true },
        { name: 'score_idx', columns: ['score'] },
        { name: 'id_hash', columns: ['id'], algorithm: 'hash' },
      ],
    });
    expect(merged.nodes[0].data.indexes?.[0].id).toBe(canvas.nodes[0].data.indexes?.[0].id);
  });

  it('drops the unique index of a column that is no longer unique, or the mark would come back', () => {
    const { merged, tables } = reimport(
      'CREATE TABLE a (code INT, CONSTRAINT uq_code UNIQUE (code)); CREATE INDEX code_idx ON a (code);',
      'CREATE TABLE a (code INT);',
    );
    expect(merged.updated[0].changes).toEqual([{ name: 'code', before: 'INT NULL UNIQUE', after: 'INT NULL' }]);
    expect(tables.a.columns.code.is_unique).toBe(false);
    expect(tables.a.indexes?.map(index => index.name)).toEqual(['code_idx']);
  });
});

describe('relations of an SQL import (BUG-144)', () => {
  const posts = (reference: string) => `CREATE TABLE posts (id BIGINT PRIMARY KEY, user_id BIGINT NOT NULL ${reference});`;
  const users = 'CREATE TABLE users (id BIGINT PRIMARY KEY);';
  const accounts = 'CREATE TABLE accounts (id BIGINT PRIMARY KEY);';

  it('updates the rules of a relation without redrawing it', () => {
    const canvas = addSQLTables(EMPTY, parseSQLToERD(users + posts('REFERENCES users (id) ON DELETE CASCADE')));
    canvas.edges[0] = { ...canvas.edges[0], label: '1:1', sourceHandle: canvas.edges[0].sourceHandle!.replace(/-source.*$/, '-source-l') };
    const merged = mergeSQLTables(canvas, parseSQLToERD(users + posts('CONSTRAINT author_fk REFERENCES users (id) ON DELETE SET NULL ON UPDATE NO ACTION')));

    expect(merged.updated).toEqual([{ name: 'posts', changes: [{
      name: 'user_id',
      before: 'FOREIGN KEY fk_posts_user_id REFERENCES users (id) ON DELETE CASCADE',
      after: 'FOREIGN KEY author_fk REFERENCES users (id) ON DELETE SET NULL',
    }] }]);
    expect(merged.edges).toEqual([{ ...canvas.edges[0], data: { on_delete: 'set null', on_update: 'no action', constraint_name: 'author_fk' } }]);
  });

  it.each([
    ['no rule and no action', 'REFERENCES users (id)', 'REFERENCES users (id) ON DELETE NO ACTION'],
    ['the automatic name', 'REFERENCES users (id)', 'CONSTRAINT FK_posts_user_id REFERENCES users (id)'],
    ['a name the SQL leaves out', 'CONSTRAINT author_fk REFERENCES users (id)', 'REFERENCES users (id)'],
  ])('sees no difference in %s', (_, before, after) => {
    expect(reimport(users + posts(before), users + posts(after)).merged.updated).toEqual([]);
  });

  it('recognizes a relation that was drawn from the primary key', () => {
    const canvas = addSQLTables(EMPTY, parseSQLToERD(users + posts('REFERENCES users (id)')));
    const [edge] = canvas.edges;
    const drawnBack: Edge = {
      ...edge, source: edge.target, target: edge.source,
      sourceHandle: edge.targetHandle!.replace(/-target.*$/, '-source'), targetHandle: edge.sourceHandle!.replace(/-source.*$/, '-target'),
    };
    const merged = mergeSQLTables({ ...canvas, edges: [drawnBack] }, parseSQLToERD(users + posts('REFERENCES users (id) ON DELETE CASCADE')));
    expect(merged.edges).toEqual([{ ...drawnBack, data: { on_delete: 'cascade', on_update: null, constraint_name: null } }]);
  });

  it('draws a new relation between the columns of the canvas', () => {
    const { canvas, merged, relations } = reimport(users + posts(''), users + posts('REFERENCES users (id)'));
    expect(merged.updated).toEqual([{ name: 'posts', changes: [{ name: 'user_id', after: 'FOREIGN KEY fk_posts_user_id REFERENCES users (id)' }] }]);
    expect(merged.nodes).toEqual(canvas.nodes);
    expect(relations).toMatchObject([{ from: 'posts.user_id', to: 'users.id' }]);
  });

  it('moves the relation of a column that refers to another table now', () => {
    const { canvas, merged, relations } = reimport(users + accounts + posts('REFERENCES users (id)'), accounts + posts('REFERENCES accounts (id)'));
    expect(merged.updated[0].changes).toEqual([{
      name: 'user_id',
      before: 'FOREIGN KEY fk_posts_user_id REFERENCES users (id)',
      after: 'FOREIGN KEY fk_posts_user_id REFERENCES accounts (id)',
    }]);
    expect(relations).toMatchObject([{ from: 'posts.user_id', to: 'accounts.id' }]);
    expect(merged.edges[0].id).toBe(canvas.edges[0].id);
  });

  it('keeps both relations of a column that is part of a composite key', () => {
    const orgs = 'CREATE TABLE orgs (id INT PRIMARY KEY); CREATE TABLE teams (org_id INT, id INT, PRIMARY KEY (org_id, id));';
    const members = (keys: string) => `${orgs} CREATE TABLE members (org_id INT, team_id INT, FOREIGN KEY (org_id) REFERENCES orgs (id)${keys});`;
    const { relations } = reimport(members(''), members(', FOREIGN KEY (org_id, team_id) REFERENCES teams (org_id, id)'));
    expect(relations.map(({ from, to }) => `${from} > ${to}`)).toEqual([
      'members.org_id > orgs.id', 'members.org_id > teams.org_id', 'members.team_id > teams.id',
    ]);
  });

  it('links a new table to the canvas', () => {
    const { merged, relations } = reimport(users, `CREATE TABLE users (id BIGINT PRIMARY KEY, name TEXT);${posts('REFERENCES users (id)')}`);
    expect(merged.updated).toEqual([{ name: 'users', changes: [{ name: 'name', after: 'TEXT NULL' }] }]);
    expect(merged.added).toEqual(['posts']);
    expect(relations).toMatchObject([{ from: 'posts.user_id', to: 'users.id' }]);
  });
});

describe('SQL import without a review (BUG-144)', () => {
  beforeAll(loadDbmlCore);

  it('adds the tables under names of their own, with the relations between them', () => {
    const first = addSQLTables(EMPTY, parseSQLToERD(canvasSql));
    const { tables, relations } = outlineErd(addSQLTables(addSQLTables(first, parseSQLToERD(canvasSql)), parseSQLToERD(canvasSql)));
    expect(Object.keys(tables)).toEqual(['users', 'posts', 'users_imported_1', 'posts_imported_1', 'users_imported_2', 'posts_imported_2']);
    expect(relations.map(({ from, to }) => `${from} > ${to}`)).toEqual([
      'posts.user_id > users.id', 'posts_imported_1.user_id > users_imported_1.id', 'posts_imported_2.user_id > users_imported_2.id',
    ]);
    expect(tables.users_imported_1.indexes).toEqual(tables.users.indexes);
  });

  it('adds only the new tables when the others are on the canvas as they are', () => {
    const canvas = addSQLTables(EMPTY, parseSQLToERD(canvasSql));
    const next = importSQLTables(canvas, parseSQLToERD(`${canvasSql}
      CREATE TABLE comments (id BIGINT PRIMARY KEY, post_id BIGINT NOT NULL REFERENCES posts (id));`));
    const { tables, relations } = outlineErd(next);
    expect(next.updated).toEqual([]);
    expect(next.added).toEqual(['comments']);
    expect(Object.keys(tables)).toEqual(['users', 'posts', 'comments']);
    expect(relations.map(({ from, to }) => `${from} > ${to}`)).toEqual(['posts.user_id > users.id', 'comments.post_id > posts.id']);
    expect(next.nodes.slice(0, 2).map(node => node.id)).toEqual(canvas.nodes.map(node => node.id));
  });

  it('adds a copy when the canvas has every table as it is', () => {
    const canvas = addSQLTables(EMPTY, parseSQLToERD(canvasSql));
    const next = importSQLTables(canvas, parseSQLToERD(canvasSql));
    expect(next.updated).toEqual([]);
    expect(next.added).toEqual(['users_imported_1', 'posts_imported_1']);
    expect(Object.keys(outlineErd(next).tables)).toEqual(['users', 'posts', 'users_imported_1', 'posts_imported_1']);
  });

  it('places the tables of a first import as they were parsed', () => {
    const imported = parseSQLToERD(canvasSql);
    const { updated, added, ...next } = importSQLTables(EMPTY, imported);
    expect({ updated, added }).toEqual({ updated: [], added: ['users', 'posts'] });
    expect(next).toEqual(addSQLTables(EMPTY, imported));
  });

  it('still matches the SQL after a save filled in the metadata from DBML', () => {
    const { nodes, edges } = addSQLTables(EMPTY, parseSQLToERD(canvasSql));
    const saved = applyDBMLMetadata(nodes, erdToDBML(nodes, edges));
    expect(saved[0].data.constraints?.some(constraint => constraint.kind === 'primary_key')).toBe(true);
    expect(saved[0].data.indexes?.some(index => index.name === 'unique:email')).toBe(true);
    expect(mergeSQLTables({ nodes: saved, edges }, parseSQLToERD(canvasSql)).updated).toEqual([]);
  });
});
