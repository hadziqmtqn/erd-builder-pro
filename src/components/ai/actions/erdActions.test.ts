import { beforeAll, describe, expect, it } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import type { Entity } from '@/types';
import { dbmlToERD } from '@/lib/dbml-converter';
import { loadDbmlCore } from '@/lib/dbml-core';
import { relationKey } from '@/lib/schema-diff';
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
