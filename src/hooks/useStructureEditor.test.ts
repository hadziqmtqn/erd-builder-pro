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
};

/** The column that the panel sends after opening `name`, changing the draft and saving. */
async function saveColumn(name: string, change: Partial<StructureDraft>) {
  const update = vi.fn(async (_patch: Record<string, any>) => undefined);
  // Simulates renders without installing a DOM test runtime.
  const render = () => { hooks.cursor = 0; return useStructureEditor(users, [users], update, 'mysql'); };
  render().editColumn(name);
  render();
  const editor = render();
  editor.setDraft({ ...editor.draft!, ...change });
  await render().save();
  return JSON.parse(JSON.stringify(update.mock.calls[0][0].column));
}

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
