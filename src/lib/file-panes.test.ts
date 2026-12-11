import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInFilePane, PANE_RELEASE, PANE_RESERVE } from './file-panes';

type ReserveDetail = { projectId: string | null; handled: boolean; chosen: Promise<boolean> };

describe('ERD-007.5 a new file waits for the choice of the open file it replaces', () => {
  beforeEach(() => { vi.stubGlobal('window', new EventTarget()); });
  afterEach(() => { vi.unstubAllGlobals(); });

  // Stands in for FileWorkspace with two files of Project 7 open.
  const twoFilesOpen = (choice: boolean) => {
    const seen: string[] = [];
    window.addEventListener(PANE_RESERVE, event => {
      const detail = (event as CustomEvent<ReserveDetail>).detail;
      seen.push(`reserve:${detail.projectId}`);
      if (detail.projectId !== '7') return;
      detail.handled = true;
      detail.chosen = Promise.resolve(choice);
    });
    window.addEventListener(PANE_RELEASE, () => seen.push('release'));
    return seen;
  };

  it('creates at once when no two files of that Project are open', async () => {
    const create = vi.fn(async () => ({ uid: 'n1' }));
    await expect(createInFilePane(7, create)).resolves.toEqual({ uid: 'n1' });
    expect(create).toHaveBeenCalledOnce();
  });

  it('creates nothing when the choice is cancelled', async () => {
    twoFilesOpen(false);
    const create = vi.fn(async () => ({ uid: 'n1' }));
    await expect(createInFilePane(7, create)).resolves.toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it('creates after the choice and keeps it for the new file', async () => {
    const seen = twoFilesOpen(true);
    const create = vi.fn(async () => ({ uid: 'n1' }));
    await expect(createInFilePane('7', create)).resolves.toEqual({ uid: 'n1' });
    expect(create).toHaveBeenCalledOnce();
    expect(seen).toEqual(['reserve:7']);
  });

  it('drops the choice when the file is not created', async () => {
    const seen = twoFilesOpen(true);
    await expect(createInFilePane(7, async () => null)).resolves.toBeNull();
    await expect(createInFilePane(7, async () => { throw new Error('offline'); })).rejects.toThrow('offline');
    expect(seen).toEqual(['reserve:7', 'release', 'reserve:7', 'release']);
  });

  it('does not ask when the file goes to another Project', async () => {
    const seen = twoFilesOpen(false);
    const create = vi.fn(async () => ({ uid: 'n1' }));
    await expect(createInFilePane(8, create)).resolves.toEqual({ uid: 'n1' });
    expect(seen).toEqual(['reserve:8']);
  });
});
