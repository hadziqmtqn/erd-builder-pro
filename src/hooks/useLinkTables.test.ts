import { describe, expect, it } from 'vitest';
import { stepAfterPick, type LinkState } from './useLinkTables';

const link = (change: Partial<LinkState>): LinkState => ({ picked: null, over: null, to: null, text: '', ...change });

describe('ERD-014.18 a click on a table in Link tables', () => {
  it('picks the main table first, and another one when that has no single key', () => {
    expect(stepAfterPick(link({}), 'users', false)).toEqual(link({ picked: 'users' }));
    expect(stepAfterPick(link({ picked: 'enrollments' }), 'users', false)).toEqual(link({ picked: 'users' }));
  });

  it('links the second table, and a table to itself only after its preview', () => {
    expect(stepAfterPick(link({ picked: 'users', over: 'orders' }), 'orders', true)).toBe('connect');
    expect(stepAfterPick(link({ picked: 'users' }), 'users', true)).toEqual(link({ picked: 'users', over: 'users' }));
    expect(stepAfterPick(link({ picked: 'users', over: 'users' }), 'users', true)).toBe('connect');
  });

  it('only shows another table while a name is asked, so that the next click links it', () => {
    const naming = link({ picked: 'users', to: 'orders', text: 'approved_by' });
    expect(stepAfterPick(naming, 'orders', true)).toBe(naming);
    const shown = stepAfterPick(naming, 'payments', true);
    expect(shown).toEqual(link({ picked: 'users', over: 'payments' }));
    expect(stepAfterPick(shown as LinkState, 'payments', true)).toBe('connect');
  });
});
