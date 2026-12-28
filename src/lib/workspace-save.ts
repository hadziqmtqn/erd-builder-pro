import { isUploadFailing } from './draft-uploads';
import { localPersistence } from './localPersistence';

interface CurrentFile { type: string; id?: string | number | null; uid?: string | null }

async function saveAndSync(flushPendingSaves: () => Promise<void>, syncDrafts: () => Promise<void>, currentFile: CurrentFile) {
  await flushPendingSaves();
  await syncDrafts();
  const pending = await localPersistence.getAllPendingSyncs();
  return pending.filter(draft => draft.type === currentFile.type && [currentFile.id, currentFile.uid].some(id => id != null && String(id) === String(draft.id)));
}

const refuseWhile = (isPending: boolean) => {
  if (isPending) throw new Error('Save your pending changes before switching workspaces.');
};

export async function flushWorkspaceChanges(flushPendingSaves: () => Promise<void>, syncDrafts: () => Promise<void>, currentFile: CurrentFile) {
  refuseWhile((await saveAndSync(flushPendingSaves, syncDrafts, currentFile)).length > 0);
}

/** For another file in the same workspace. A draft that the server did not take stays in this browser and is sent later (BUG-200). */
export async function flushFileChanges(flushPendingSaves: () => Promise<void>, syncDrafts: () => Promise<void>, currentFile: CurrentFile) {
  refuseWhile((await saveAndSync(flushPendingSaves, syncDrafts, currentFile)).some(draft => !isUploadFailing(draft)));
}
