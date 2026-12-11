import { describe, expect, it } from 'vitest';
import { tableClickAction } from './useERDPanels';

describe('ERD-007.3 one click on a table opens its editor', () => {
  it('opens the editor when none is open', () => {
    expect(tableClickAction(null, 'users', false)).toBe('open');
  });

  it('only selects when the click lands on a handle or a menu button', () => {
    expect(tableClickAction(null, 'users', true)).toBe('none');
  });

  it('moves an open editor to the clicked table', () => {
    expect(tableClickAction('orders', 'users', false)).toBe('move');
    expect(tableClickAction('orders', 'users', true)).toBe('move');
  });

  it('leaves the editor alone when its own table is clicked again', () => {
    expect(tableClickAction('users', 'users', false)).toBe('none');
  });
});
