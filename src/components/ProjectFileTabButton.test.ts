import { describe, expect, it } from 'vitest';
import { splitBlockedReason } from './ProjectFileTabButton';

describe('splitBlockedReason (ERD-007.4)', () => {
  it('explains that a narrow window cannot split, before any other reason', () => {
    expect(splitBlockedReason(true, true)).toMatch(/wider window/);
    expect(splitBlockedReason(true, false)).toMatch(/wider window/);
  });

  it('explains that a Project with one file cannot split', () => {
    expect(splitBlockedReason(false, true)).toMatch(/at least 2 files/);
  });

  it('lets a file that is not open join split view', () => {
    expect(splitBlockedReason(false, false)).toBeNull();
  });
});
