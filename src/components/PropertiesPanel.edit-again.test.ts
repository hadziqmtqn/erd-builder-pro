import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const told = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: told, info() {}, success() {} } }));
const flow = vi.hoisted(() => ({ nodes: [] as unknown[] }));
vi.mock('@xyflow/react', async original => ({ ...await original<typeof import('@xyflow/react')>(), useReactFlow: () => ({ getNodes: () => flow.nodes }) }));

import type { RefusedName } from '@/hooks/useEditingEntity';
import { elements, run, step } from '@/lib/testing-react';
import type { Column, Entity } from '@/types';
import PropertiesPanel from './PropertiesPanel';

const column = (id: string): Column => ({ id: `c-${id}`, name: id, type: 'INT', is_pk: false, is_nullable: false });
const table = (id: string, ...columns: string[]): Entity => ({ id, name: id, x: 0, y: 0, color: '#000', columns: columns.map(column), constraints: [], indexes: [] });
const users = table('users', 'id', 'email');

/** The table editor with `refusedName`, and every edit and every press of "Edit again" that leaves it. */
async function openEditor(refusedName: RefusedName | null = null) {
  const sent = vi.fn(), again = vi.fn();
  const page = await run(() => PropertiesPanel({ selectedEntity: users, onUpdateEntity: sent, onDeleteEntity: () => {}, refusedName, onEditAgain: again }));
  const find = (matches: (props: any) => boolean) => elements(page.result.current).find(element => matches(element.props))!.props;
  const nameOf = (id: string) => () => find(props => props.placeholder === 'Column name' && props.value !== undefined && elements(page.result.current)
    .some(row => row.props['data-column-id'] === id && elements(row).some(field => field.props === props)));
  const leave = async (field: () => any, value: string) => {
    await step(() => field().onChange({ target: { value } }));
    await step(() => field().onBlur({ target: { value } }));
  };
  return { ...page, sent, again, tableName: () => find(props => props['data-table-name-input']), columnName: nameOf('c-email'), leave };
}

beforeEach(() => {
  flow.nodes = [users, table('orders', 'id')].map(data => ({ id: data.id, data }));
  vi.stubGlobal('requestAnimationFrame', () => 0);
});
afterEach(() => {
  told.mockClear();
  vi.unstubAllGlobals();
});

describe('ERD-014.3 a refused name can be edited again', () => {
  it('gives the typed name of a table to the button in the message', async () => {
    const { tableName, leave, sent, again, unmount } = await openEditor();
    await leave(tableName, 'orders');

    expect(sent).not.toHaveBeenCalled();
    expect(tableName().value).toBe('users');
    const [, { action }] = told.mock.calls[0];
    expect(action.label).toBe('Edit again');
    action.onClick();
    expect(again).toHaveBeenCalledWith({ tableId: 'users', name: 'orders' });
    await unmount();
  });

  it('gives the typed name of a column, and which column it was', async () => {
    const { columnName, leave, again, unmount } = await openEditor();
    await leave(columnName, 'id');

    told.mock.calls[0][1].action.onClick();
    expect(again).toHaveBeenCalledWith({ tableId: 'users', columnId: 'c-email', name: 'id' });
    await unmount();
  });

  it('puts the typed name back in its field, and sends it only once it can be used', async () => {
    const { tableName, leave, sent, unmount } = await openEditor({ tableId: 'users', name: 'orders' });
    expect(tableName().value).toBe('orders');
    expect(sent).not.toHaveBeenCalled();

    await leave(tableName, 'orders_old');
    expect(sent.mock.calls.map(([edited]) => edited.name)).toEqual(['orders_old']);
    await unmount();
  });

  it('puts the typed name of a column back', async () => {
    const { columnName, unmount } = await openEditor({ tableId: 'users', columnId: 'c-email', name: 'id' });
    expect(columnName().value).toBe('id');
    await unmount();
  });
});
