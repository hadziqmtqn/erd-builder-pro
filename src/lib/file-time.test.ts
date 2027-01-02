import { describe, expect, it } from 'vitest';
import { shortFileTime } from './file-time';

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
