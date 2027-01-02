import { describe, expect, it } from 'vitest';
import { matchStart, nameRank } from '../../shared/name-match';

describe('nameRank (ERD-014.14)', () => {
  it.each([
    ['Orders', 'ord', 0],
    ['Big order', 'ord', 1],
    ['order_items', 'ITEMS', 1],
    ['pre-order', 'ord', 1],
    ['Shop (orders)', 'ord', 1],
    ['reorder', 'ord', 2],
    ['Invoices', 'ord', -1],
    ['Orders', '', -1],
  ])('%s for "%s" is %i', (name, query, rank) => {
    expect(nameRank(name, query)).toBe(rank);
  });

  it('marks the start of a word before the same text inside an earlier word', () => {
    expect(matchStart('reorder order', 'order')).toBe(8);
    expect(nameRank('reorder order', 'order')).toBe(1);
  });
});
