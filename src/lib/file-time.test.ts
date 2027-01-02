import { describe, expect, it } from 'vitest';
import { longFileTime, shortFileTime } from './file-time';

const now = new Date(2027, 0, 2, 13, 0);
const at = (...parts: [number, number, number, number?, number?]) => shortFileTime(new Date(...(parts as [number, number, number, number, number])).toISOString(), now);

describe('shortFileTime', () => {
  it('counts minutes and hours of today', () => {
    expect(at(2027, 0, 2, 12, 59)).toBe('1 min ago');
    expect(shortFileTime(now.toISOString(), now)).toBe('Just now');
    expect(at(2027, 0, 2, 9, 30)).toBe('3 h ago');
  });
  it('names yesterday, also when it is only a few hours ago', () => expect(at(2027, 0, 1, 23, 0)).toBe('Yesterday'));
  it('shows the year only when it is another one', () => {
    expect(at(2026, 11, 24, 8, 0)).toBe('24 Dec 2026');
    expect(shortFileTime(new Date(2027, 2, 4, 8, 0).toISOString(), new Date(2027, 4, 1))).toBe('4 Mar');
  });
  it('shows nothing for a missing or unreadable time', () => {
    expect(shortFileTime(undefined, now)).toBe('');
    expect(shortFileTime('soon', now)).toBe('');
  });
});

describe('longFileTime', () => {
  const long = (...parts: [number, number, number, number, number]) => longFileTime(new Date(...parts).toISOString(), now);
  it('says in full how long ago it was, for a week', () => {
    expect(long(2027, 0, 2, 12, 59)).toBe('1 minute ago');
    expect(long(2027, 0, 2, 12, 55)).toBe('5 minutes ago');
    expect(long(2027, 0, 2, 11, 30)).toBe('1 hour ago');
    expect(long(2027, 0, 1, 23, 0)).toBe('Yesterday');
    expect(long(2026, 11, 27, 8, 0)).toBe('6 days ago');
  });
  it('then shows the date with its year', () => expect(long(2026, 11, 26, 8, 0)).toBe('26 Dec 2026'));
  it('shows nothing for a missing time and never a time ahead', () => {
    expect(longFileTime(null, now)).toBe('');
    expect(long(2027, 0, 2, 13, 5)).toBe('Just now');
  });
});
