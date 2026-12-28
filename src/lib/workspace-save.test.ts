import { beforeEach, describe, expect, it, vi } from 'vitest';
import { localPersistence } from './localPersistence';
import { noteConflictedUpload, noteFailedUpload } from './draft-uploads';
import { flushFileChanges, flushWorkspaceChanges } from './workspace-save';

vi.mock('./localPersistence', () => ({ localPersistence: { getAllPendingSyncs: vi.fn() } }));

describe('SH-002 workspace save gate', () => {
  const currentFile = { type: 'notes', id: 7, uid: 'unsaved' };
  beforeEach(() => vi.mocked(localPersistence.getAllPendingSyncs).mockResolvedValue([]));

  it('persists the current edit before syncing it with the old workspace still selected', async () => {
    const calls: string[] = [];
    await flushWorkspaceChanges(async () => { calls.push('local'); }, async () => { calls.push('server'); }, currentFile);
    expect(calls).toEqual(['local', 'server']);
  });

  it('refuses a switch after a failed local save', async () => {
    const sync = vi.fn();
    await expect(flushWorkspaceChanges(async () => { throw new Error('disk full'); }, sync, currentFile)).rejects.toThrow('disk full');
    expect(sync).not.toHaveBeenCalled();
  });

  it.each([7, 'unsaved'])('refuses a switch while the current file draft %s remains pending', async id => {
    vi.mocked(localPersistence.getAllPendingSyncs).mockResolvedValue([{ type: 'notes', id }] as any);
    await expect(flushWorkspaceChanges(async () => {}, async () => {}, currentFile)).rejects.toThrow('pending changes');
  });

  it('retains old drafts without trapping the user in a different workspace', async () => {
    const retained = [{ type: 'notes', id: 'other-Team' }, { type: 'drawings', id: 7 }] as any;
    vi.mocked(localPersistence.getAllPendingSyncs).mockResolvedValue(retained);
    await expect(flushWorkspaceChanges(async () => {}, async () => {}, currentFile)).resolves.toBeUndefined();
    expect(retained).toHaveLength(2);
  });

  it('lets another file open while the server does not take the draft, but not while the user has to choose a version (BUG-200)', async () => {
    const draft = { type: 'notes', id: 7, updated_at: 1 } as any;
    vi.mocked(localPersistence.getAllPendingSyncs).mockResolvedValue([draft]);
    noteFailedUpload(draft, false);
    await expect(flushFileChanges(async () => {}, async () => {}, currentFile)).resolves.toBeUndefined();
    await expect(flushWorkspaceChanges(async () => {}, async () => {}, currentFile)).rejects.toThrow('pending changes');
    noteConflictedUpload(draft);
    await expect(flushFileChanges(async () => {}, async () => {}, currentFile)).rejects.toThrow('pending changes');
  });
});
