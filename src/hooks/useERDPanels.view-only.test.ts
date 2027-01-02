import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const setSelectedNodeId = vi.hoisted(() => vi.fn());
vi.mock('@/providers/WorkspaceContext', () => ({ useWorkspace: () => ({ setSelectedNodeId }) }));

import { run, step } from '@/lib/testing-react';
import { useERDPanels } from './useERDPanels';

const nodes = ['users', 'orders', 'logs'].map(id => ({ id, position: { x: 0, y: 0 }, data: { id, name: id, columns: [] } })) as any;
const edges = [{ id: 'e1', source: 'orders', target: 'users', sourceHandle: 'col-user_id-source', targetHandle: 'col-id-target' }] as any;
const open = (canEdit: boolean, more = {}) => run(() => useERDPanels({ nodes, edges, canEdit, isActive: true, shortcutEnabled: true, diffPending: false, startsOpen: true, isPhone: false, ...more }));

beforeEach(() => { vi.stubGlobal('Element', class {}); });
afterEach(() => { vi.unstubAllGlobals(); setSelectedNodeId.mockClear(); });

describe('ERD-014.3 what the panel is about', () => {
  it('is nothing when a file opens', async () => {
    const { result, unmount } = await open(true);
    expect(result.current).toMatchObject({ isOpen: true, selection: null, focus: null, tab: 'tables' });
    await unmount();
  });

  it('opens the editor of a relationship, with the columns at both ends', async () => {
    const { result, unmount } = await open(true);
    await step(() => result.current.openRelationship('e1'));
    expect(result.current.selectedEdge?.id).toBe('e1');
    expect([...result.current.focus!.tables]).toEqual(['orders', 'users']);
    expect(result.current.activeColumns.has('orders', 'user_id') && result.current.activeColumns.has('users', 'id')).toBe(true);
    await unmount();
  });

  it('only points at a table or a relationship in a file that cannot be changed', async () => {
    const { result, unmount } = await open(false);
    await step(() => result.current.openRelationship('e1'));
    expect(result.current).toMatchObject({ selection: null, selectedEdge: null, pointedId: 'e1' });
    expect([...result.current.focus!.tables]).toEqual(['orders', 'users']);

    await step(() => result.current.onNodeClick('users', {} as EventTarget));
    expect(result.current).toMatchObject({ selection: null, pointedId: 'users' });
    expect([...result.current.focus!.edges]).toEqual(['e1']);
    expect(setSelectedNodeId).toHaveBeenLastCalledWith('users');

    await step(() => result.current.deselect());
    expect(result.current.focus).toBeNull();
    await unmount();
  });

  it('brings the list back after an editor, and closes a sheet', async () => {
    const desktop = await open(true);
    await step(() => desktop.result.current.openTable('users'));
    await step(() => desktop.result.current.deselect());
    expect(desktop.result.current.isOpen).toBe(true);
    await desktop.unmount();

    const phone = await open(true, { startsOpen: false, isPhone: true });
    await step(() => phone.result.current.openTable('users'));
    expect(phone.result.current.isOpen).toBe(true);
    await step(() => phone.result.current.deselect());
    expect(phone.result.current.isOpen).toBe(false);
    await phone.unmount();
  });
});
