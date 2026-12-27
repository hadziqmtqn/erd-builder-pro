import { beforeAll, describe, expect, it } from 'vitest';
import { dbmlToERD } from '@/lib/dbml-converter';
import { loadDbmlCore } from '@/lib/dbml-core';
import { computeSchemaDiff, relationKey } from '@/lib/schema-diff';
import { mergeSchemaChanges } from '@/lib/schema-merge';
import { erdActions } from './erdActionConfigs';
import { applyToErdContent, type ErdApplyResult } from './erdActions';

const canvas = () => dbmlToERD(`Table users {
  id BIGINT [pk, not null]
  login VARCHAR(255) [not null]
  existing_name VARCHAR(40) [not null]
  old_field INT
}

Table admins {
  id BIGINT [pk, not null]
  role VARCHAR(20)
}

Table posts {
  id BIGINT [pk, not null]
  user_id BIGINT
}

Ref: posts.user_id > users.id`);
type Canvas = ReturnType<typeof canvas>;

const table = ({ nodes }: Pick<Canvas, 'nodes'>, name: string) => nodes.find(node => node.data.name === name)!;
const columns = (erd: Pick<Canvas, 'nodes'>, name: string) => Object.fromEntries(table(erd, name).data.columns.map(column => [column.name, column]));

/** Append on the ERD canvas while these tables are selected. */
const append = (erd: Canvas, answer: unknown, ...selected: string[]) => {
  const ids = selected.map(name => table(erd, name).id);
  const content = typeof answer === 'string' ? answer : JSON.stringify(answer);
  return applyToErdContent(erd.nodes, erd.edges, 'erd-edit-column', content, { selectedNodeId: ids[0] ?? null, selectedNodeIds: ids });
};
/** Review Changes and Merge Selected, with every kind of change selected unless the test names some. */
const merge = (erd: Canvas, result: ErdApplyResult, selected = ['new', 'modified', 'deleted']) => {
  const diff = computeSchemaDiff(erd.nodes, erd.edges, result.nodes, result.edges);
  const approved = diff.changes.filter(change => selected.includes(change.state)).map(change => change.id);
  const merged = mergeSchemaChanges(erd.nodes, erd.edges, result.nodes, result.edges, diff, approved);
  return { ...merged, changes: diff.changes.map(change => `${change.state} ${change.label}`) };
};

const add = (name: string) => ({ type: 'add_column', column: { name, type: 'VARCHAR', is_nullable: true, is_pk: false, max_length: 20 } });
const drop = (column: string) => ({ type: 'drop_column', column });
const modify = (column: unknown, changes: object) => ({ type: 'modify_column', column, changes });

describe('BUG-179 Append applies an Edit Columns answer', () => {
  beforeAll(async () => { await loadDbmlCore(); }, 60_000);

  const examplePrompt = (erd: Canvas, ...selected: string[]) => {
    const nodes = selected.map(name => table(erd, name));
    return erdActions.find(action => action.id === 'erd-edit-column')!.buildPrompt({ ...erd, selectedNode: nodes[0], multiSelectedNodes: nodes });
  };

  it('applies the example its own prompt gives for one table, also after the selection changed', () => {
    const erd = canvas();
    const result = append(erd, examplePrompt(erd, 'users'), 'posts')!;

    expect(columns(result, 'users')).toMatchObject({
      email: { type: 'VARCHAR', max_length: 100, is_nullable: false, comment: 'Harus unik' },
      existing_name: { type: 'TEXT', max_length: null, is_nullable: true, comment: 'Catatan baru' },
    });
    expect(columns(result, 'users')).not.toHaveProperty('old_field');
    expect(table(result, 'posts')).toEqual(table(erd, 'posts'));
  });

  it('applies the example its own prompt gives for several tables', () => {
    const erd = canvas();
    const result = append(erd, examplePrompt(erd, 'users', 'admins'), 'users', 'admins')!;

    expect(columns(result, 'users')).toHaveProperty('email');
    expect(columns(result, 'users')).not.toHaveProperty('old_field');
    expect(columns(result, 'admins').role).toMatchObject({ type: 'DECIMAL', max_length: null, numeric_precision: 10, numeric_scale: 2, comment: 'Role akses' });
  });

  it.each([
    ['type', { type: 'BIGINT' }, { type: 'BIGINT', max_length: null }],
    ['type to one without a length', { type: 'TEXT' }, { type: 'TEXT', max_length: null }],
    ['type and keeps the length that still fits', { type: 'CHAR' }, { type: 'CHAR', max_length: 255 }],
    ['length', { max_length: 500 }, { max_length: 500 }],
    ['length given in the type', { type: 'VARCHAR(500)' }, { max_length: 500 }],
    ['precision given in the type', { type: 'DECIMAL(12,4)' }, { type: 'DECIMAL', max_length: null, numeric_precision: 12, numeric_scale: 4 }],
    ['nullable', { is_nullable: true }, { is_nullable: true }],
    ['name', { name: 'username' }, { name: 'username' }],
    ['comment', { comment: 'Unique' }, { comment: 'Unique' }],
  ])('changes the %s of a column, named by text or as an object', (_change, changes, expected) => {
    const erd = canvas();
    const before = columns(erd, 'users').login;

    for (const column of ['login', { name: 'Login' }]) {
      const result = append(erd, { users: { mutations: [modify(column, changes)] } }, 'users')!;
      expect(table(result, 'users').data.columns[1]).toEqual({ ...before, ...expected });
    }
  });

  it('gives every new column an id and a place of its own', () => {
    const result = append(canvas(), {
      users: { mutations: [add('phone'), drop('login'), add('locale')] },
      admins: { mutations: [add('phone')] },
    }, 'users', 'admins')!;
    const ids = result.nodes.flatMap(node => node.data.columns.map(column => column.id));
    const places = table(result, 'users').data.columns.map(column => column.sort_order);

    expect(Object.keys(columns(result, 'users'))).toEqual(['id', 'existing_name', 'old_field', 'phone', 'locale']);
    expect(new Set(ids).size).toBe(ids.length);
    expect(places).toEqual([...new Set(places)].sort((a, b) => a! - b!));
  });

  it('changes a column that an answer adds again instead of making a twin', () => {
    const erd = canvas();
    const once = merge(erd, append(erd, { users: { mutations: [add('phone')] } })!);
    const longer = { ...add('Phone'), column: { ...add('Phone').column, max_length: 40 } };

    expect(once.changes).toEqual(['new users.phone']);
    expect(merge(once, append(once, { users: { mutations: [add('phone')] } })!).changes).toEqual([]);
    const again = merge(once, append(once, { users: { mutations: [longer] } })!);
    expect(again.changes).toEqual(['modified users.phone']);
    expect(columns(again, 'users').Phone).toMatchObject({ id: columns(once, 'users').phone.id, max_length: 40 });
  });

  it.each([['no table', []], ['another table', ['posts']]])('changes the table that the answer names while %s is selected', (_case, selected) => {
    const erd = canvas();
    const result = append(erd, { Users: { mutations: [add('phone')] } }, ...selected)!;

    expect(columns(result, 'users')).toHaveProperty('phone');
    expect(columns(result, 'posts')).toEqual(columns(erd, 'posts'));
  });

  it('applies an answer that has a code block for each table', () => {
    const block = (name: string) => `\`\`\`json\n${JSON.stringify({ [name]: { mutations: [add('phone')] } })}\n\`\`\``;
    const result = append(canvas(), `Users:\n${block('users')}\n\nAdmins:\n${block('admins')}`, 'users', 'admins')!;

    expect(columns(result, 'users')).toHaveProperty('phone');
    expect(columns(result, 'admins')).toHaveProperty('phone');
  });

  it('uses the selected table for an answer that names none', () => {
    expect(columns(append(canvas(), { mutations: [add('phone')] }, 'admins')!, 'admins')).toHaveProperty('phone');
    const several = append(canvas(), { mutations: [modify('role', { comment: 'Access' }), add('phone')] }, 'posts', 'admins')!;
    expect(columns(several, 'admins')).toMatchObject({ role: { comment: 'Access' }, phone: { max_length: 20 } });
    expect(columns(several, 'posts')).not.toHaveProperty('phone');
  });

  it.each([
    ['names no table while none is selected', { mutations: [add('phone')] }, []],
    ['names a table that is not on the canvas', { invoices: { mutations: [add('phone')] } }, ['users']],
    ['changes only columns that the table does not have', { users: { mutations: [drop('phone'), modify('phone', { type: 'TEXT' })] } }, ['users']],
  ])('has nothing to apply when the answer %s', (_case, answer, selected) => {
    expect(append(canvas(), answer, ...selected)).toBeNull();
  });

  it('removes the relationship of a dropped column and keeps that of a renamed one after the merge', () => {
    const erd = canvas();
    const after = (mutation: object) => {
      const merged = merge(erd, append(erd, { posts: { mutations: [mutation] } }, 'posts')!);
      return merged.edges.map(edge => relationKey(edge, merged.nodes));
    };

    expect(after(drop('user_id'))).toEqual([]);
    expect(after(modify('user_id', { name: 'author_id' }))).toEqual(['posts.author_id>users.id']);
  });

  it('renames a column in place, and keeps both columns and relationships when only the new name is selected', () => {
    const erd = canvas();
    const result = append(erd, { posts: { mutations: [modify('user_id', { name: 'author_id' })] } }, 'posts')!;
    const renamed = merge(erd, result);
    const both = merge(erd, result, ['new']);

    expect(columns(renamed, 'posts').author_id.id).toBe(columns(erd, 'posts').user_id.id);
    expect(renamed.edges.map(edge => edge.id)).toEqual(erd.edges.map(edge => edge.id));

    expect(Object.keys(columns(both, 'posts'))).toEqual(['id', 'user_id', 'author_id']);
    expect(both.edges.map(edge => relationKey(edge, both.nodes))).toEqual(['posts.user_id>users.id', 'posts.author_id>users.id']);
    // A save keeps one row per id, so a shared id would lose the new column and its relationship.
    expect(new Set(table(both, 'posts').data.columns.map(column => column.id)).size).toBe(3);
    expect(new Set(both.edges.map(edge => edge.id)).size).toBe(2);
  });
});
