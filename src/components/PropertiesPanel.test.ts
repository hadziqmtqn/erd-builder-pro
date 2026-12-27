import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the table editor and the canvas hook without a DOM runtime, each with its own working state, so that a deletion
// in the editor reaches Undo through the same functions as in the app.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, runEffects: false }));
const react = vi.hoisted(() => ({
  useState: (initial: unknown) => {
    const { slots } = hooks;
    const index = hooks.cursor++;
    if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
    return [slots[index], (next: unknown) => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }];
  },
  useRef: (current: unknown) => hooks.slots[hooks.cursor++] ??= { current },
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void) => { if (hooks.runEffects) effect(); },
}));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), ...react }));
vi.mock('@xyflow/react', async original => ({
  ...await original<typeof import('@xyflow/react')>(),
  useNodesState: (initial: unknown) => [...react.useState(initial), vi.fn()],
  useEdgesState: (initial: unknown) => [...react.useState(initial), vi.fn()],
  useReactFlow: () => ({ setViewport: vi.fn(), getNodes: () => [], getEdges: () => [] }),
}));
vi.mock('@/hooks/useERDHistoryShortcuts', () => ({ useERDHistoryShortcuts: () => {} }));
vi.mock('@/contexts/FileSessionContext', () => ({ useEditorActive: () => () => true }));

import { useERDSession } from '@/hooks/useERDSession';
import type { WaitingEditRef } from '@/hooks/useWaitingTableEdit';
import { generatePostgreSQL } from '@/lib/sql-generator';
import type { Column, Entity } from '@/types';
import ConfirmModal from './ConfirmModal';
import PropertiesPanel from './PropertiesPanel';

const column = (id: string): Column => ({ id, name: id, type: 'VARCHAR', is_pk: false, is_nullable: true });
const users: Entity = {
  id: 'users', name: 'users', x: 0, y: 0, color: '#000',
  columns: [column('email'), column('status'), column('nick')],
  constraints: [
    { id: 'c1', entity_id: 'users', kind: 'unique', name: 'users_status_nick', column_ids: ['status', 'nick'] },
    { id: 'c2', entity_id: 'users', kind: 'check', name: 'email_filled', column_ids: [], expression: "email <> ''" },
  ],
  indexes: [
    { id: 'i1', entity_id: 'users', name: 'users_email_status', column_ids: ['email', 'status'], is_unique: true },
    { id: 'i2', entity_id: 'users', name: 'users_email_nick', column_ids: ['email', 'nick'] },
  ],
};

function elements(node: ReactNode): ReactElement<any>[] {
  const found: ReactElement<any>[] = [];
  Children.forEach(node, child => {
    if (isValidElement<{ children?: ReactNode }>(child)) found.push(child, ...elements(child.props.children));
  });
  return found;
}

/** A table editor that stays open. Every step renders it with the table and the handler of that moment, as React does. */
function openEditor(table: () => Entity, onUpdateEntity: () => (entity: Entity) => void, waitingEditRef?: WaitingEditRef) {
  const slots: unknown[] = [];
  const render = () => {
    const props = { selectedEntity: table(), onUpdateEntity: onUpdateEntity(), waitingEditRef, onDeleteEntity: vi.fn() };
    Object.assign(hooks, { slots, cursor: 0, runEffects: true });
    const rendered = elements(PropertiesPanel(props));
    hooks.runEffects = false;
    return rendered;
  };
  const rows = () => render().filter(element => element.props['data-column-id']);
  const inRow = (id: string, matches: (props: any) => boolean) =>
    elements(rows().find(row => row.props['data-column-id'] === id)).find(element => matches(element.props))!.props;
  const name = (id: string) => inRow(id, props => props.placeholder === 'Column name');
  const leave = (id: string) => name(id).onBlur({ target: { value: name(id).value } });

  return {
    render,
    ids: () => rows().map(row => row.props['data-column-id']),
    /** Sends the edits that wait. The canvas changes, so the editor renders again. */
    settle: () => { vi.runAllTimers(); render(); },
    names: () => rows().map(row => name(row.props['data-column-id']).value),
    type: (id: string, value: string) => name(id).onChange({ target: { value } }),
    leave,
    /** Clicks More settings while the name has the focus: the press comes first, and then the name is left. */
    openMore: (id: string) => {
      inRow(id, props => props.render?.props['aria-label']?.startsWith('More settings')).render.props.onMouseDown?.();
      leave(id);
    },
    makeUnique: (id: string) => inRow(id, props => props.onCheckedChange).onCheckedChange(true),
    toggleKey: (id: string) => inRow(id, props => props['aria-label']?.startsWith('Primary key')).onClick(),
    addColumn: () => render().find(element => element.props.children?.type === Plus)!.props.onClick(),
    askToDelete: (id: string) => inRow(id, props => props.title === 'Delete column').onClick(),
    confirm: () => render().find(element => element.type === ConfirmModal)!.props.onConfirm(),
  };
}

/** Clicks Delete column in the row of this column and confirms it. */
function deleteColumn(editor: ReturnType<typeof openEditor>, id: string) {
  editor.askToDelete(id);
  editor.confirm();
  editor.settle();
}

/** The canvas with one table. */
function openCanvas(data = users) {
  const slots: unknown[] = [];
  const canvas = () => {
    Object.assign(hooks, { slots, cursor: 0 });
    return useERDSession(false, true, true, () => {});
  };
  canvas().setNodes([{ id: 'users', type: 'entity', position: { x: 0, y: 0 }, data }]);
  return { canvas, table: () => canvas().nodes[0].data };
}

/** The canvas and an editor on its table that stays open. */
function setup(data = users) {
  const { canvas, table } = openCanvas(data);
  const editor = openEditor(table, () => canvas().updateEntity);
  editor.render();
  // The editor renders again after every change of the canvas.
  const change = (step: () => void) => { step(); editor.render(); };
  return {
    canvas, table, editor, change,
    undo: () => change(() => canvas().undo()),
    redo: () => change(() => canvas().redo()),
    names: () => table().columns.map(item => item.name),
    keys: () => table().columns.filter(item => item.is_pk).map(item => item.name),
  };
}

const scroll = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', scroll.mockReset());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('BUG-171 deleting a column in the table editor', () => {
  it('deletes the indexes and constraints that use it, and keeps the others', () => {
    const onUpdateEntity = vi.fn();
    deleteColumn(openEditor(() => users, () => onUpdateEntity), 'status');

    expect(onUpdateEntity).toHaveBeenCalledTimes(1);
    expect(onUpdateEntity.mock.calls[0][0]).toEqual({
      ...users,
      columns: [users.columns[0], users.columns[2]],
      constraints: [users.constraints![1]],
      indexes: [users.indexes![1]],
    });
  });

  it('is taken back as a whole by Undo, and done again by Redo', () => {
    const { canvas, table } = openCanvas();

    deleteColumn(openEditor(table, () => canvas().updateEntity), 'status');
    const deleted = table();
    expect(generatePostgreSQL(deleted)).not.toContain('users_email_status');
    expect(generatePostgreSQL(deleted)).not.toContain('users_status_nick');

    canvas().undo();
    expect(table()).toEqual(users);
    expect(generatePostgreSQL(table())).toBe(generatePostgreSQL(users));

    canvas().redo();
    expect(table()).toEqual(deleted);
  });
});

describe('BUG-174 a table editor that stays open while the table changes outside it', () => {
  it('shows what Undo and Redo bring back, and the next edit keeps it', () => {
    const { table, editor, undo, redo, names } = setup();
    deleteColumn(editor, 'status');

    undo();
    expect(editor.names()).toEqual(['email', 'status', 'nick']);
    deleteColumn(editor, 'nick');
    expect(names()).toEqual(['email', 'status']);
    expect(table().indexes).toEqual([users.indexes![0]]);
    expect(table().constraints).toEqual([users.constraints![1]]);

    undo();
    redo();
    expect(editor.names()).toEqual(['email', 'status']);
    editor.toggleKey('email');
    editor.settle();
    expect(names()).toEqual(['email', 'status']);
  });

  it('sends nothing when a field only loses the focus, so Redo stays', () => {
    const { canvas, table, editor, undo, redo, names } = setup();
    deleteColumn(editor, 'status');

    undo();
    editor.leave('nick');
    expect(table()).toEqual(users);
    expect(canvas().canRedo).toBe(true);

    redo();
    editor.leave('nick');
    expect(names()).toEqual(['email', 'nick']);
  });

  it('sends nothing when a typed name is put back before the field is left', () => {
    const { canvas, table, editor, undo } = setup();
    deleteColumn(editor, 'status');

    undo();
    editor.type('nick', 'nickname');
    editor.type('nick', 'nick');
    editor.leave('nick');
    expect(table()).toEqual(users);
    expect(canvas().canRedo).toBe(true);
  });

  it('keeps what another member saved when the file is loaded again', () => {
    const { canvas, table, editor, change, names } = setup();
    const saved = { ...users, columns: [{ ...users.columns[0], type: 'TEXT' }, users.columns[1], users.columns[2], column('phone')] };

    change(() => canvas().setNodes(nodes => nodes.map(node => ({ ...node, data: saved }))));
    expect(editor.names()).toEqual(['email', 'status', 'nick', 'phone']);
    editor.toggleKey('nick');
    editor.settle();
    expect(names()).toEqual(['email', 'status', 'nick', 'phone']);
    expect(table().columns[0].type).toBe('TEXT');
  });

  it('keeps a name that is still being typed, and sends it on top of the new version', () => {
    const { table, editor, undo, names } = setup();
    deleteColumn(editor, 'status');
    editor.type('nick', 'nickname');

    undo();
    expect(editor.names()).toEqual(['email', 'status', 'nickname']);
    expect(table()).toEqual(users);

    editor.leave('nick');
    expect(names()).toEqual(['email', 'status', 'nickname']);
  });

  it('sends an edit that was still waiting on top of the new version, as one step for Undo', () => {
    const { table, editor, undo, names, keys } = setup();
    deleteColumn(editor, 'status');
    editor.toggleKey('email');

    undo();
    editor.settle();
    expect(names()).toEqual(['email', 'status', 'nick']);
    expect(keys()).toEqual(['email']);

    undo();
    expect(table()).toEqual(users);
  });

  it('sends a waiting edit once when a field is left before it goes out', () => {
    const { table, editor, change, undo, names, keys } = setup();
    editor.toggleKey('email');
    editor.type('nick', 'nickname');
    change(() => editor.leave('nick'));
    editor.settle();
    expect(names()).toEqual(['email', 'status', 'nickname']);
    expect(keys()).toEqual(['email']);

    undo();
    expect(table()).toEqual(users);
  });

  it('deletes only the confirmed column when Undo ran behind the question', () => {
    const { editor, undo, names } = setup();
    deleteColumn(editor, 'status');
    editor.askToDelete('nick');

    undo();
    editor.confirm();
    expect(editor.names()).toEqual(['email', 'status']);
    editor.settle();
    expect(names()).toEqual(['email', 'status']);
  });

  it('does not send a name that is still being typed together with an edit that was waiting', () => {
    const { editor, names, keys } = setup();
    editor.toggleKey('email');
    editor.type('nick', 'nickn');

    editor.settle();
    expect(names()).toEqual(['email', 'status', 'nick']);
    expect(keys()).toEqual(['email']);
    expect(editor.names()).toEqual(['email', 'status', 'nickn']);
  });

  it('sends a waiting edit to its own table after another table was selected', () => {
    const onUpdateEntity = vi.fn();
    let selected = users;
    const editor = openEditor(() => selected, () => onUpdateEntity);
    editor.toggleKey('email');

    selected = { ...users, id: 'orders', name: 'orders', columns: [column('total')] };
    editor.render();
    expect(editor.names()).toEqual(['total']);
    editor.settle();
    expect(onUpdateEntity).toHaveBeenCalledTimes(1);
    expect(onUpdateEntity.mock.calls[0][0]).toMatchObject({ id: 'users', columns: [{ id: 'email', is_pk: true }, {}, {}] });
    expect(editor.names()).toEqual(['total']);
  });

  it('scrolls to a column that is added in the editor, not to one that Undo brings back', () => {
    const { editor, undo } = setup();
    deleteColumn(editor, 'status');

    undo();
    expect(scroll).not.toHaveBeenCalled();
    editor.addColumn();
    editor.render();
    editor.render();
    expect(scroll).toHaveBeenCalledTimes(1);
  });
});

describe('BUG-175 a new column name that another column has', () => {
  const error = vi.spyOn(toast, 'error');
  const refused = () => error.mock.calls.map(([message]) => message);
  beforeEach(() => { error.mockClear(); });

  it('goes back when the field is left, so that the next edit does not send it', () => {
    const { canvas, editor, names, keys } = setup();
    editor.type('nick', ' Status ');
    editor.leave('nick');
    expect(refused()).toEqual(['Column name "Status" already exists in this table']);
    expect(editor.names()).toEqual(['email', 'status', 'nick']);
    expect(canvas().canUndo).toBe(false);

    editor.toggleKey('email');
    editor.settle();
    expect(names()).toEqual(['email', 'status', 'nick']);
    expect(keys()).toEqual(['email']);
  });

  it.each([
    ['that waits', ['toggleKey', 'type', 'leave']],
    ['that is made before the field is left', ['type', 'toggleKey', 'leave']],
  ] as const)('goes back alone, without the edit %s', (_, steps) => {
    const { editor, names, keys } = setup();
    const act = { toggleKey: () => editor.toggleKey('email'), type: () => editor.type('nick', 'status'), leave: () => editor.leave('nick') };
    steps.forEach(step => act[step]());
    editor.settle();
    expect(editor.names()).toEqual(['email', 'status', 'nick']);
    expect(names()).toEqual(['email', 'status', 'nick']);
    expect(keys()).toEqual(['email']);
    expect(refused()).toHaveLength(1);
  });

  it('goes back when More settings is opened, and a free name is sent then', () => {
    const { table, editor, names } = setup();
    editor.type('nick', 'nickname');
    editor.openMore('nick');
    expect(names()).toEqual(['email', 'status', 'nickname']);

    editor.type('nick', 'status');
    editor.openMore('nick');
    editor.makeUnique('nick');
    editor.settle();
    expect(names()).toEqual(['email', 'status', 'nickname']);
    expect(table().columns[2].is_unique).toBe(true);
  });

  it('is replaced by a free name in an added column', () => {
    const { editor, names } = setup();
    editor.addColumn();
    editor.addColumn();
    const added = editor.ids()[4];
    editor.type(added, 'email');
    editor.leave(added);
    expect(editor.names()).toEqual(['email', 'status', 'nick', 'new_column', 'new_column_1']);
    editor.settle();
    expect(names()).toEqual(['email', 'status', 'nick', 'new_column', 'new_column_1']);
  });

  it('is replaced by a free name when Redo brings back a column that has it', () => {
    const { editor, undo, redo, names } = setup();
    editor.addColumn();
    editor.settle();
    undo();
    editor.addColumn();
    redo();
    editor.settle();
    expect(names()).toEqual(['email', 'status', 'nick', 'new_column', 'new_column_1']);
  });

  it('stays in a table that already has it twice', () => {
    const { editor, names, keys } = setup({ ...users, columns: [column('email'), { ...column('copy'), name: 'email' }] });
    editor.leave('copy');
    editor.toggleKey('copy');
    editor.settle();
    expect(names()).toEqual(['email', 'email']);
    expect(keys()).toEqual(['email']);
    expect(refused()).toEqual([]);
  });
});

it('BUG-183 lets the app send the edit of a button before its 300 ms are over, and then sends it only once', () => {
  const onUpdateEntity = vi.fn();
  const waitingEditRef: WaitingEditRef = { current: null };
  const editor = openEditor(() => users, () => onUpdateEntity, waitingEditRef);
  editor.toggleKey('email');
  expect(onUpdateEntity).not.toHaveBeenCalled();

  void waitingEditRef.current!();
  expect(onUpdateEntity).toHaveBeenCalledOnce();
  expect(onUpdateEntity.mock.calls[0][0].columns[0]).toMatchObject({ id: 'email', is_pk: true });
  expect(waitingEditRef.current).toBeNull();

  vi.runAllTimers();
  expect(onUpdateEntity).toHaveBeenCalledOnce();
});
