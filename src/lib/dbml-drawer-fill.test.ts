import { describe, expect, it, vi } from 'vitest';
import { shouldFillDbmlFromCanvas, shouldLoadSavedDbml } from './dbml-drawer-fill';

describe('shouldFillDbmlFromCanvas', () => {
  const base = { open: true, tableCount: 3, content: '', draftDirty: false, isReadable: () => true };

  it('fills an untouched empty editor when the drawer opens on a canvas with tables', () => {
    expect(shouldFillDbmlFromCanvas(base)).toBe(true);
  });

  it('keeps text the user deleted on purpose (BUG-111)', () => {
    expect(shouldFillDbmlFromCanvas({ ...base, draftDirty: true })).toBe(false);
    expect(shouldFillDbmlFromCanvas({ ...base, content: '  \n', draftDirty: true })).toBe(false);
  });

  it('does not fill a closed drawer, an empty canvas or an editor that has text', () => {
    expect(shouldFillDbmlFromCanvas({ ...base, open: false })).toBe(false);
    expect(shouldFillDbmlFromCanvas({ ...base, tableCount: 0 })).toBe(false);
    expect(shouldFillDbmlFromCanvas({ ...base, content: 'Table users {\n  id int\n}' })).toBe(false);
  });

  it('replaces saved text that cannot be read, but never what the user is typing', () => {
    const isReadable = vi.fn(() => false);
    const unreadable = { ...base, content: 'Table users {\n  created_at timestamp [default: now()]\n}', isReadable };
    expect(shouldFillDbmlFromCanvas(unreadable)).toBe(true);
    isReadable.mockClear();
    expect(shouldFillDbmlFromCanvas({ ...unreadable, draftDirty: true })).toBe(false);
    expect(shouldFillDbmlFromCanvas({ ...unreadable, open: false })).toBe(false);
    expect(isReadable).not.toHaveBeenCalled(); // it parses the whole text, so not on every key
  });
});

describe('shouldLoadSavedDbml', () => {
  it('loads the saved source for a new diagram, even over a draft', () => {
    expect(shouldLoadSavedDbml({ diagramChanged: true, draftDirty: true })).toBe(true);
    expect(shouldLoadSavedDbml({ diagramChanged: true, draftDirty: false })).toBe(true);
  });

  it('refreshes an untouched editor when the saved source changes', () => {
    expect(shouldLoadSavedDbml({ diagramChanged: false, draftDirty: false })).toBe(true);
  });

  it('keeps an edited draft, including an emptied one (BUG-111)', () => {
    expect(shouldLoadSavedDbml({ diagramChanged: false, draftDirty: true })).toBe(false);
  });
});
