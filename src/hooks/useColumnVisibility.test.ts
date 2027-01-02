import { beforeEach, describe, expect, it, vi } from 'vitest';

const react = vi.hoisted(() => ({ state: undefined as any }));
vi.mock('react', () => ({
  useState: (initial: any) => { react.state ??= initial(); return [react.state, (change: any) => { react.state = change(react.state); }]; },
  useEffect: () => {}, useCallback: (callback: unknown) => callback,
}));

import { fileColumns } from '@/components/project-files/columns';
import { useColumnVisibility } from './useColumnVisibility';

const use = () => useColumnVisibility('columns', fileColumns(true));
const shown = () => use().visibleCols().map(column => column.id);

describe('the columns a user chose (ERD-014.5)', () => {
  beforeEach(() => { react.state = undefined; });

  it('hides a column with the first click when the stored choice does not know it', () => {
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ type: true, updated: true, created: false }), setItem: () => {} });
    expect(shown()).toContain('creator');
    use().toggle('creator');
    expect(shown()).not.toContain('creator');
    use().toggle('creator');
    expect(shown()).toContain('creator');
  });

  it('shows a column that is hidden by default with the first click', () => {
    vi.stubGlobal('localStorage', { getItem: () => '{}', setItem: () => {} });
    use().toggle('status');
    expect(shown()).toContain('status');
  });
});
