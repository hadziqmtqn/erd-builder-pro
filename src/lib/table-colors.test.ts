import { describe, expect, it } from 'vitest';
import { colorChoices, TABLE_COLORS } from './table-colors';

describe('the colors of a table', () => {
  it('have its own color too when it is not one of the list', () => {
    expect(colorChoices('#6366F1')).toBe(TABLE_COLORS);
    expect(colorChoices('#123456').at(-1)).toEqual({ name: 'Its own color', value: '#123456' });
  });

  it('are the list for a table without a color', () => {
    expect(colorChoices(null)).toBe(TABLE_COLORS);
    expect(colorChoices(undefined)).toBe(TABLE_COLORS);
  });
});
