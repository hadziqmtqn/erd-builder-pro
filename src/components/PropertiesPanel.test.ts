import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the table editor and the canvas hook without a DOM runtime, each with its own working state, so that a deletion
// in the editor reaches Undo through the same functions as in the app.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0 }));
const react = vi.hoisted(() => ({
  useState: (initial: unknown) => {
    const { slots } = hooks;
    const index = hooks.cursor++;
    if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
    return [slots[index], (next: unknown) => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }];
  },
  useRef: (current: unknown) => hooks.slots[hooks.cursor++] ??= { current },
  useCallback: (callback: unknown) => callback,
  useEffect: () => {},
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

/** Opens the table editor, clicks Delete column in the row of this column and confirms it. */
function deleteColumn(selectedEntity: Entity, id: string, onUpdateEntity: (entity: Entity) => void) {
  const slots: unknown[] = [];
  const editor = () => {
    Object.assign(hooks, { slots, cursor: 0 });
    return elements(PropertiesPanel({ selectedEntity, onUpdateEntity, onDeleteEntity: vi.fn() }));
  };
  const row = editor().find(element => element.props['data-column-id'] === id)!;
  elements(row).find(element => element.props.title === 'Delete column')!.props.onClick();
  editor().find(element => element.type === ConfirmModal)!.props.onConfirm();
  vi.runAllTimers();
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('BUG-171 deleting a column in the table editor', () => {
  it('deletes the indexes and constraints that use it, and keeps the others', () => {
    const onUpdateEntity = vi.fn();
    deleteColumn(users, 'status', onUpdateEntity);

    expect(onUpdateEntity).toHaveBeenCalledTimes(1);
    expect(onUpdateEntity.mock.calls[0][0]).toEqual({
      ...users,
      columns: [users.columns[0], users.columns[2]],
      constraints: [users.constraints![1]],
      indexes: [users.indexes![1]],
    });
  });

  it('is taken back as a whole by Undo, and done again by Redo', () => {
    const slots: unknown[] = [];
    const canvas = () => {
      Object.assign(hooks, { slots, cursor: 0 });
      return useERDSession(false, true, true, () => {});
    };
    const table = () => canvas().nodes[0].data;
    canvas().setNodes([{ id: 'users', type: 'entity', position: { x: 0, y: 0 }, data: users }]);

    deleteColumn(table(), 'status', canvas().updateEntity);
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
