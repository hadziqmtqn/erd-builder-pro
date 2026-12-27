import { beforeEach, describe, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0 }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useMemo: (create: () => unknown) => create(),
  useCallback: (callback: unknown) => callback,
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = initial;
    return [hooks.slots[index], (next: unknown) => { hooks.slots[index] = next; }];
  },
  useEffect: (effect: () => void, deps: unknown[]) => {
    const index = hooks.cursor++;
    const previous = hooks.slots[index] as unknown[] | undefined;
    if (previous?.every((dep, i) => Object.is(dep, deps[i]))) return;
    hooks.slots[index] = deps;
    effect();
  },
}));

import { useStructureEditor, type StructureDraft } from './useStructureEditor';

const users = {
  table_name: 'users',
  columns: [
    { name: 'role', type: 'text', full_type: 'text', is_nullable: false, column_default: 'member', default_sql: "(_utf8mb4'member')", extra: '', comment: '' },
    { name: 'created_at', type: 'timestamp', full_type: 'timestamp', is_nullable: false, column_default: 'CURRENT_TIMESTAMP', extra: '', comment: '' },
  ],
  indexes: [
    { name: 'users_role', algorithm: 'BTREE', is_unique: false, column_name: 'role,created_at' },
    { name: 'users_lower', algorithm: 'BTREE', is_unique: true, column_name: '(`created_at`, (lower(`role`)))', columns: ['created_at', null], definition: 'CREATE UNIQUE INDEX `users_lower` USING BTREE ON `users` (`created_at`, (lower(`role`)))' },
  ],
};

/** Opens an item of `users` in the panel, changes the draft and saves. Gives the panel before the change and what it sent. */
async function saveDraft(open: (editor: ReturnType<typeof useStructureEditor>) => void, change: Partial<StructureDraft>) {
  const update = vi.fn(async (_patch: Record<string, any>) => undefined);
  // Simulates renders without installing a DOM test runtime.
  const render = () => { hooks.cursor = 0; return useStructureEditor(users, [users], update, 'mysql'); };
  open(render());
  render();
  const editor = render();
  editor.setDraft({ ...editor.draft!, ...change });
  await render().save();
  return { editor, sent: JSON.parse(JSON.stringify(update.mock.calls[0]?.[0] ?? null)) };
}

/** The column that the panel sends after opening `name`, changing the draft and saving. */
const saveColumn = async (name: string, change: Partial<StructureDraft>) => (await saveDraft(editor => editor.editColumn(name), change)).sent.column;

beforeEach(() => { hooks.slots = []; });

describe('BUG-163 column defaults in the structure panel', () => {
  it('leaves a default out of the request until the user changes it', async () => {
    expect(await saveColumn('role', { columnComment: 'Role' })).not.toHaveProperty('column_default');
    hooks.slots = [];
    expect(await saveColumn('role', { columnDefault: 'admin' })).toMatchObject({ column_default: "'admin'" });
    hooks.slots = [];
    expect(await saveColumn('role', { columnDefault: '' })).toMatchObject({ column_default: '' });
  });

  it('keeps sending a default that the server does not know how to keep', async () => {
    expect(await saveColumn('created_at', { columnComment: 'Created' })).toMatchObject({ column_default: 'CURRENT_TIMESTAMP', comment: 'Created' });
  });
});

describe('BUG-180 indexes that are more than their columns', () => {
  const saveIndex = (name: string, change: Partial<StructureDraft>) => saveDraft(editor => editor.editIndex(name), change);

  it('shows the definition and sends only the name', async () => {
    const { editor, sent } = await saveIndex('users_lower', { indexName: 'lower_users' });
    expect(editor.draft).toMatchObject({ indexDefinition: users.indexes[1].definition, indexColumns: [] });
    expect(editor.isDirty).toBe(false);
    expect(sent).toMatchObject({ indexName: 'users_lower', index: { name: 'lower_users' } });
    expect(Object.keys(sent.index)).toEqual(['name']);
  });

  it('has nothing to save while the name is the same', async () => {
    expect((await saveIndex('users_lower', {})).sent).toBeNull();
  });

  it('still sends every field of an index that is only its columns', async () => {
    const { editor, sent } = await saveIndex('users_role', { indexUnique: true });
    expect(editor.draft).toMatchObject({ indexDefinition: '', indexColumns: ['role', 'created_at'] });
    expect(editor.isDirty).toBe(false);
    expect(sent.index).toEqual({ name: 'users_role', columns: ['role', 'created_at'], is_unique: true, algorithm: 'btree' });
  });
});

describe('BUG-192 a foreign key to another MySQL database', () => {
  const crmUsers = { column: 'user_id', ref_schema: 'crm', ref_table: 'crm.users', ref_column: 'id', constraint_name: 'orders_user_fk', on_delete: 'NO ACTION', on_update: 'NO ACTION' };
  const orders = { table_name: 'orders', columns: [{ name: 'user_id', type: 'int', full_type: 'int', is_nullable: true }], foreign_keys: [crmUsers] };
  const local = { table_name: 'users', columns: [{ name: 'uid', type: 'int', full_type: 'int' }] };
  const open = (table = orders) => {
    const render = () => { hooks.cursor = 0; return useStructureEditor(table, [local, table], vi.fn(), 'mysql'); };
    render().editColumn('user_id');
    render();
    return render;
  };
  const names = (items: any[]) => items.map(item => item.table_name ?? item.name);

  it('offers its table and column next to the tables of the open database', () => {
    const render = open();
    const editor = render();
    expect(editor.draft).toMatchObject({ refTable: 'crm.users', refColumn: 'id' });
    expect(names(editor.referenceTables)).toEqual(['crm.users', 'users', 'orders']);
    expect(names(editor.referenceColumns)).toEqual(['id']);
    editor.setDraft({ ...editor.draft!, refTable: 'users', refColumn: '' });
    expect(names(render().referenceColumns)).toEqual(['uid']);
    expect(names(render().referenceTables)).toContain('crm.users');
  });

  it('offers only the tables of the open database for any other key', () => {
    const { ref_schema: _, ...key } = crmUsers;
    expect(names(open({ ...orders, foreign_keys: [{ ...key, ref_table: 'users', ref_column: 'uid' }] as any })().referenceTables)).toEqual(['users', 'orders']);
  });
});
