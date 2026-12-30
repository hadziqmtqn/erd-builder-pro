import { describe, expect, it } from 'vitest';
import { isoWeek, weeksBefore } from './iso-week';

describe('isoWeek', () => {
  it.each([
    ['2026-12-27T23:59:59Z', '2026-W52'],
    ['2026-12-28T00:00:00Z', '2026-W53'],
    ['2026-12-31T12:00:00Z', '2026-W53'],
    ['2027-01-01T00:00:00Z', '2026-W53'],
    ['2027-01-03T23:59:59Z', '2026-W53'],
    ['2027-01-04T00:00:00Z', '2027-W01'],
    // The last days of December can already be in week 1 of the next year.
    ['2024-12-29T12:00:00Z', '2024-W52'],
    ['2024-12-30T12:00:00Z', '2025-W01'],
    // A leap year that starts on a Thursday has 53 weeks too.
    ['2032-01-01T12:00:00Z', '2032-W01'],
    ['2032-12-31T12:00:00Z', '2032-W53'],
    ['2026-01-01T12:00:00Z', '2026-W01'],
  ])('%s is in %s', (moment, week) => {
    expect(isoWeek(new Date(moment))).toBe(week);
  });

  it('uses UTC, not the time zone of the sender', () => {
    // Monday 04:00 in Jakarta is still Sunday in UTC.
    expect(isoWeek(new Date('2027-01-04T04:00:00+07:00'))).toBe('2026-W53');
  });

  it('goes back whole weeks over the turn of the year', () => {
    expect(isoWeek(weeksBefore(new Date('2027-01-06T08:00:00Z'), 1))).toBe('2026-W53');
    expect(isoWeek(weeksBefore(new Date('2027-01-06T08:00:00Z'), 2))).toBe('2026-W52');
  });
});
