import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Diagnostic } from '@codemirror/lint';
import { EditorState } from '@codemirror/state';
import type { Edge, Node } from '@xyflow/react';
import type { Entity } from '@/types';
import { applyToErdContent } from '@/components/ai/actions/erdActions';
import { createDBMLLinter } from '@/components/diagram/DBMLEditorLinter';
import { dbmlToERD, erdToDBML } from '../dbml-converter';
import { loadDbmlCore } from '../dbml-core';
import { canRelateTypes } from '../relation-types';
import { relationKey } from '../schema-diff';
import { COLUMN_TYPES } from '../utils';

// There is no DOM here to run an editor in, so the tests call the function the extension would run.
vi.mock('@codemirror/lint', () => ({ linter: (source: unknown) => source }));
beforeAll(() => loadDbmlCore(), 60_000);

async function lint(text: string) {
  const run = createDBMLLinter() as unknown as (view: { state: EditorState }) => Promise<Diagnostic[]>;
  return (await run({ state: EditorState.create({ doc: text }) })).map(diagnostic => diagnostic.message);
}

function readErrors(text: string) {
  try {
    dbmlToERD(text);
    return [];
  } catch (error) {
    return (error as Error).message.split('\n');
  }
}

const relations = ({ nodes, edges }: { nodes: Node<Entity>[]; edges: Edge[] }) => edges.map(edge => relationKey(edge, nodes)).sort();

describe('BUG-178 column types of a DBML relationship', () => {
  it('are judged by one rule in the reader and in the linter, for every pair of types', async () => {
    const written = (type: string, table: string, size: string) => type === 'ENUM' ? `${table}_enum`
      : /^(VAR)?CHAR$/.test(type) ? `${type}(${size})` : /^(DECIMAL|NUMERIC)$/.test(type) ? `${type}(1${size},2)` : type;
    const table = (name: string, size: string) => `Enum ${name}_enum {\n  ${name}\n}\n\nTable ${name} {\n${
      COLUMN_TYPES.map(type => `  ${type.toLowerCase()} ${written(type, name, size)}`).join('\n')}\n}\n`;
    const pairs = COLUMN_TYPES.flatMap(child => COLUMN_TYPES.map(parent => [child, parent]));
    const text = `${table('children', '2')}\n${table('parents', '4')}\n${
      pairs.map(([child, parent]) => `Ref: children.${child.toLowerCase()} > parents.${parent.toLowerCase()}`).join('\n')}`;
    const refused = pairs.filter(([child, parent]) => !canRelateTypes(child, parent)).map(pair => pair.join('-'));
    const pairOf = (message: string) => message.match(/children\.(\w+)"? is .+ but "?parents\.(\w+)/)?.slice(1).join('-').toUpperCase() ?? message;

    expect(readErrors(text).map(pairOf)).toEqual(refused);
    expect((await lint(text)).map(pairOf)).toEqual(refused);
  });

  it('can be read again after the canvas wrote them, by the editor, AI Append and MCP', async () => {
    const pairs = COLUMN_TYPES.flatMap(child => COLUMN_TYPES.filter(parent => canRelateTypes(child, parent)).map(parent => [child, parent]));
    const table = (name: string, x: number, type: string): Node<Entity> => ({
      id: name, type: 'entity', position: { x, y: 0 },
      data: { id: name, name, x, y: 0, color: '#000', columns: [{ id: `${name}-id`, name: 'ref', type, is_pk: x > 0, is_nullable: false, enum_values: type === 'ENUM' ? 'draft, sent' : '' }] },
    });
    const canvas = {
      nodes: pairs.flatMap(([child, parent], index) => [table(`child_${index}`, 0, child), table(`parent_${index}`, 600, parent)]),
      edges: pairs.map((_, index): Edge => ({
        id: `e${index}`, source: `child_${index}`, sourceHandle: `col-child_${index}-id-source`, target: `parent_${index}`, targetHandle: `col-parent_${index}-id-target`, label: '1:N',
      })),
    };
    const drawn = relations(canvas);
    const text = erdToDBML(canvas.nodes, canvas.edges);

    expect(drawn).toHaveLength(pairs.length);
    expect(await lint(text)).toEqual([]);
    expect(relations(dbmlToERD(text))).toEqual(drawn);
    expect(relations(applyToErdContent([], [], 'erd-generate-sql', text)!)).toEqual(drawn);
    const appended = applyToErdContent(canvas.nodes, canvas.edges, 'erd-generate-sql', `${text}\n\nTable tags {\n  id BIGINT [pk]\n}`)!;
    expect(relations(appended)).toEqual(drawn);
    expect(appended.nodes).toHaveLength(canvas.nodes.length + 1);
  });

  it('refuses types of different families, with the columns in the message', async () => {
    const text = 'Table users {\n  id uuid [pk]\n}\n\nTable posts {\n  user_id char(36)\n}\n\nRef: posts.user_id > users.id';

    expect(readErrors(text)).toEqual(['Type mismatch: "posts.user_id" is char but "users.id" is uuid']);
    expect(await lint(text)).toEqual([expect.stringContaining('posts.user_id is char(36) but users.id is uuid')]);
  });
});
