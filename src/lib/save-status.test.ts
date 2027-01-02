import { describe, expect, it } from 'vitest';
import { holdFor, saveStatus, type SaveFacts } from './save-status';

const settled: SaveFacts = { isStoreFailing: false, isUploadFailing: false, isEditing: false, isStoring: false, isUnsent: false, isOnline: true };
const status = (facts: Partial<SaveFacts>) => saveStatus({ ...settled, ...facts });

describe('saveStatus', () => {
  it('says Saved only when nothing waits', () => {
    expect(status({})).toBe('saved');
    expect(status({ isStoring: true })).toBe('saving');
    expect(status({ isUnsent: true })).toBe('saving');
    expect(status({ isEditing: true })).toBe('editing');
  });

  it('says Not saved when the server refused the draft, also while the user goes on editing', () => {
    expect(status({ isUploadFailing: true, isUnsent: true })).toBe('failed');
    expect(status({ isUploadFailing: true, isUnsent: true, isStoring: true, isEditing: true })).toBe('failed');
  });

  it('forgets a failed upload once its draft is gone', () => {
    expect(status({ isUploadFailing: true })).toBe('saved');
  });

  it('says that the browser keeps the changes while it is offline', () => {
    expect(status({ isOnline: false })).toBe('saved');
    expect(status({ isOnline: false, isUnsent: true })).toBe('offline');
    expect(status({ isOnline: false, isUnsent: true, isUploadFailing: true })).toBe('offline');
  });

  it('puts an edit that only this tab has before everything else', () => {
    expect(status({ isOnline: false, isUnsent: true, isStoreFailing: true })).toBe('failed');
  });
});

describe('holdFor', () => {
  it('keeps Saving for 600 ms', () => {
    expect(holdFor('saving', 'saved', 150)).toBe(450);
    expect(holdFor('saving', 'saved', 900)).toBe(0);
  });

  it('never delays a failure or the start of a save', () => {
    expect(holdFor('saving', 'failed', 10)).toBe(0);
    expect(holdFor('saved', 'saving', 10)).toBe(0);
  });
});
