import { afterEach, describe, expect, it, vi } from 'vitest';

const guard = vi.hoisted(() => ({ ask: null as null | (() => Promise<boolean>) }));
vi.mock('./useLeaveGuard', () => ({ useLeaveGuard: (_isOn: boolean, ask: () => Promise<boolean>) => { guard.ask = ask; } }));

import { describeChanges } from '@/components/db-connect/LeaveChangesDialog';
import { run, step } from '@/lib/testing-react';
import { useLeaveChanges } from './useLeaveChanges';

const store = vi.fn(async () => {});
const page = async () => {
  const { result } = await run(() => useLeaveChanges({ isDirty: true, store }));
  const mayLeave = vi.fn();
  const leave = () => step(() => { void guard.ask!().then(mayLeave); });
  return { result, leave, mayLeave };
};
afterEach(() => { store.mockReset(); vi.unstubAllGlobals(); });

describe('ERD-014.2 leaving the DB Client with changes', () => {
  it('leaves after the changes are saved', async () => {
    const { result, leave, mayLeave } = await page();
    await leave();
    expect(result.current.isAsking).toBe(true);
    await step(async () => { expect(await result.current.save()).toBe(true); });
    expect(store).toHaveBeenCalledTimes(1);
    expect(mayLeave).toHaveBeenCalledWith(true);
    expect(result.current.isAsking).toBe(false);
  });

  it('stays, with the reason, when the database refuses them', async () => {
    const { result, leave, mayLeave } = await page();
    store.mockRejectedValue(new Error('Duplicate entry'));
    await leave();
    await step(async () => { expect(await result.current.save()).toBe('Duplicate entry'); });
    expect(mayLeave).not.toHaveBeenCalled();
    expect(result.current.isAsking).toBe(true);
  });

  it.each([['discard', true], ['stay', false]] as const)('%s answers %s and saves nothing', async (choice, answer) => {
    const { result, leave, mayLeave } = await page();
    await leave();
    await step(() => result.current[choice]());
    expect(mayLeave).toHaveBeenCalledExactlyOnceWith(answer);
    expect(store).not.toHaveBeenCalled();
  });

  it('a second request takes the place of the first', async () => {
    const { result, leave, mayLeave } = await page();
    await leave();
    await leave();
    await step(() => result.current.discard());
    expect(mayLeave.mock.calls).toEqual([[false], [true]]);
  });

  it('says what was changed', () => {
    const none = { table: 'produk', rowCount: 0, isNewRow: false, isRowChanged: false };
    expect(describeChanges({ ...none, rowCount: 3 })).toBe('You changed 3 rows in produk. They are not in the database yet.');
    expect(describeChanges({ ...none, rowCount: 1 })).toBe('You changed 1 row in produk. The change is not in the database yet.');
    expect(describeChanges({ ...none, isRowChanged: true, isNewRow: true })).toBe('You added a row to produk. It is not in the database yet.');
    expect(describeChanges(none)).toBe('You changed the structure of produk. The change is not in the database yet.');
  });
});
