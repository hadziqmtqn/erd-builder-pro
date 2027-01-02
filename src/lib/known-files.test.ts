import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetKnownFiles, knownFile, rememberFiles, useKnownNames } from './known-files';
import { run, step } from './testing-react';

afterEach(() => { forgetKnownFiles(); vi.unstubAllGlobals(); });

describe('useKnownNames (ERD-014.5)', () => {
  it('changes when a known file has another name, and not when a list shows it again', async () => {
    const { result, unmount } = await run(useKnownNames);
    const before = result.current;
    await step(() => rememberFiles('notes', [{ id: 1, uid: 'n-1', title: 'Needs', project_id: 7 }]));
    await step(() => rememberFiles('notes', [{ id: 1, uid: 'n-1', title: 'Needs', project_id: 8 }]));
    expect(result.current).toBe(before);
    expect(knownFile('notes', '1')).toEqual({ title: 'Needs', projectId: '8' });
    await step(() => rememberFiles('notes', [{ uid: 'n-1', title: 'New needs' }]));
    expect(result.current).not.toBe(before);
    await unmount();
  });
});
