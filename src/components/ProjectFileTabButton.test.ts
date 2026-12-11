import { describe, expect, it } from 'vitest';
import { splitBlockedReason } from './ProjectFileTabButton';

describe('splitBlockedReason (ERD-007.4)', () => {
  it('explains that a narrow window cannot split, before any other reason', () => {
    expect(splitBlockedReason(true, true, true, 0)).toMatch(/wider window/);
    expect(splitBlockedReason(true, false, false, 0)).toMatch(/wider window/);
  });

  it('explains that a Project with one file cannot split', () => {
    expect(splitBlockedReason(false, true, true, 0)).toMatch(/at least 2 files/);
  });

  it('points the open file to another tab before split view starts', () => {
    expect(splitBlockedReason(false, false, true, 0)).toMatch(/another file's tab/);
  });

  it('lets any other file open in split view', () => {
    expect(splitBlockedReason(false, false, false, 0)).toBeNull();
    expect(splitBlockedReason(false, false, false, 2)).toBeNull();
  });

  it('lets an open pane take part once two files are open', () => {
    expect(splitBlockedReason(false, false, true, 2)).toBeNull();
  });
});
