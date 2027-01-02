import { describe, expect, it, vi } from 'vitest';
import { createActiveColumns } from './ERDPanelContext';

describe('the columns that the panel is about', () => {
  it('belong to one table each', () => {
    const active = createActiveColumns();
    active.set([{ tableId: 'orders', columnId: 'user_id' }, { tableId: 'users', columnId: 'id' }]);
    expect(active.has('orders', 'user_id')).toBe(true);
    expect(active.has('orders', 'id')).toBe(false);
    active.set([]);
    expect(active.has('users', 'id')).toBe(false);
  });

  it('tell the tables when they change, until a table is gone', () => {
    const active = createActiveColumns();
    const listener = vi.fn();
    const leave = active.subscribe(listener);
    active.set([{ tableId: 'users', columnId: 'id' }]);
    leave();
    active.set([]);
    expect(listener).toHaveBeenCalledOnce();
  });
});
