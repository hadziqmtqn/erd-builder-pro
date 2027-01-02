import { describe, expect, it } from 'vitest';
import { arrangeTabs, splitBlockedReason, tabsThatFit } from './file-tabs';

const files = Array.from({ length: 13 }, (_, index) => ({ key: `f${index + 1}`, updatedAt: `2026-12-${String(10 + index).padStart(2, '0')}T00:00:00Z` }));
const mouse = { isTouch: false, recent: [] as string[] };

describe('tabsThatFit', () => {
  it('gives every tab at least 140 px', () => expect(tabsThatFit(6 * 142, false)).toBe(6));
  it('narrows the tabs to 124 px to keep five of them', () => {
    expect(tabsThatFit(5 * 126 - 2, false)).toBe(5);
    expect(tabsThatFit(5 * 126 - 3, false)).toBe(4);
  });
  it('keeps 160 px on a touch screen', () => expect(tabsThatFit(5 * 162 - 3, true)).toBe(4));
});

describe('arrangeTabs', () => {
  it('shows every file when all of them fit, at most 190 px wide', () => {
    const { shown, rest, width } = arrangeTabs(files.slice(0, 3), { ...mouse, open: ['f2'], room: 900 });
    expect([shown.length, rest.length, width]).toEqual([3, 0, 190]);
    expect(arrangeTabs(files.slice(0, 3), { ...mouse, isTouch: true, open: ['f2'], room: 900 }).width).toBe(200);
  });
  it('keeps the order of the files whichever one was used last', () => {
    const { shown, rest } = arrangeTabs(files, { ...mouse, open: ['f9'], recent: ['f9', 'f2', 'f12', 'f1'], room: 4 * 142 - 2 });
    expect(shown.map(file => file.key)).toEqual(['f1', 'f2', 'f9', 'f12']);
    expect(rest.slice(0, 2).map(file => file.key)).toEqual(['f13', 'f11']);
  });
  it('always shows the open files, also when nothing fits', () => {
    const { shown, rest, width } = arrangeTabs(files, { ...mouse, open: ['f3', 'f7'], room: 60 });
    expect(shown.map(file => file.key)).toEqual(['f3', 'f7']);
    expect(rest).toHaveLength(11);
    expect(width).toBe(96);
  });
  it('moves the file that was used longest ago to the list when another one is picked from it', () => {
    const room = 3 * 142 - 2;
    const before = arrangeTabs(files, { ...mouse, open: ['f1'], recent: ['f1', 'f2', 'f3'], room });
    expect(before.shown.map(file => file.key)).toEqual(['f1', 'f2', 'f3']);
    const after = arrangeTabs(files, { ...mouse, open: ['f8'], recent: ['f8', 'f1', 'f2', 'f3'], room });
    expect(after.shown.map(file => file.key)).toEqual(['f1', 'f2', 'f8']);
    expect(after.rest[0].key).toBe('f3');
  });
  it('divides the room equally', () => expect(arrangeTabs(files.slice(0, 4), { ...mouse, open: [], room: 4 * 160 - 2 }).width).toBe(158));
  it('does not count an open file that is not in the Project', () => {
    expect(arrangeTabs(files.slice(0, 2), { ...mouse, open: ['gone'], room: 900 }).shown).toHaveLength(2);
    expect(arrangeTabs([], { ...mouse, open: ['gone'], room: 900 })).toMatchObject({ shown: [], rest: [], width: 0 });
  });
});

describe('splitBlockedReason (ERD-007.4)', () => {
  it('explains that a narrow window cannot split, before any other reason', () => {
    expect(splitBlockedReason(true, true)).toMatch(/wider window/);
    expect(splitBlockedReason(true, false)).toMatch(/wider window/);
  });
  it('explains that a Project with one file cannot split', () => expect(splitBlockedReason(false, true)).toMatch(/at least 2 files/));
  it('lets a file that is not open join split view', () => expect(splitBlockedReason(false, false)).toBeNull());
});
