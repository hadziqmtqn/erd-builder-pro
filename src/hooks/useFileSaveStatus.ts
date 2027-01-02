import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { DraftType } from '@/types';
import { useWorkspace } from '@/providers/WorkspaceContext';
import { getDraftOwner, localPersistence } from '@/lib/localPersistence';
import { isUploadConflicted, isUploadFailing } from '@/lib/draft-uploads';
import { draftSignal, isDraftUnsent } from '@/lib/unsent-drafts';
import { holdFor, saveStatus, type SaveStatus } from '@/lib/save-status';
import { offerLatestVersion } from './useSyncService';
import type { PaneFile } from '@/lib/file-panes';

const DRAFT_TYPE: Record<PaneFile['type'], DraftType> = {
  notes: DraftType.NOTES, erd: DraftType.ERD, flowchart: DraftType.FLOWCHART, drawings: DraftType.DRAWINGS,
};

interface OpenedFile { type: PaneFile['type']; ids: (string | number)[] }

/** A guest has no server, and a draft saved before CLD-012 has no owner. */
const owners = () => [...new Set([getDraftOwner(), ''])];
const someDraft = (type: DraftType, ids: OpenedFile['ids'], test: (draft: { type: DraftType; id: string | number; owner_user_id: string }) => boolean) =>
  ids.some(id => owners().some(owner => test({ type, id, owner_user_id: owner })));

/**
 * What the row of an open file says about its changes, for this workspace's editor. Null until that is known. `file.ids`
 * holds each identifier its draft can have.
 */
export function useFileSaveStatus(file: OpenedFile | null): { status: SaveStatus | null; isStoreFailing: boolean; retry: () => void } {
  const { failedSaves, noteEdits, flowchartEdits, waitingTableEditRef, isLocalSaving, isOnline, syncDrafts } = useWorkspace();
  const ids = (file?.ids ?? []).map(String).join('|');
  const type = file ? DRAFT_TYPE[file.type] : null;
  const fileRef = useRef(file);
  fileRef.current = file;

  useEffect(() => {
    const opened = fileRef.current;
    if (type) opened?.ids.forEach(id => { void localPersistence.readDraftState(type, id).catch(() => {}); });
  }, [type, ids]);

  const isOpen = (uid: string | null) => uid !== null && ids.split('|').includes(uid);
  // Each value is a plain string or boolean, so a change elsewhere does not render the row again.
  const draft = useSyncExternalStore(draftSignal.subscribe, () => {
    if (!file || !type) return 'unknown';
    const states = file.ids.map(id => isDraftUnsent(getDraftOwner(), type, id));
    if (states.every(state => state === undefined)) return 'unknown';
    if (!states.some(Boolean)) return 'sent';
    if (someDraft(type, file.ids, isUploadConflicted)) return 'conflicted';
    return someDraft(type, file.ids, isUploadFailing) ? 'failing' : 'unsent';
  });
  const isStoreFailing = useSyncExternalStore(failedSaves.subscribe, () => !!file && !!type && file.ids.some(id => failedSaves.has(type, id)));
  useEffect(() => (file && type ? failedSaves.showInRow(type, file.ids) : undefined), [failedSaves, type, file?.ids.join()]);
  const edits = file?.type === 'notes' ? noteEdits : flowchartEdits;
  const isWaiting = useSyncExternalStore(edits.subscribe, () => file?.type !== 'erd' && file?.type !== 'drawings' && (isOpen(edits.waiting) || isOpen(edits.typing)));
  const isEditing = useSyncExternalStore(waitingTableEditRef.subscribe, () => (file?.type === 'erd' || file?.type === 'flowchart') && waitingTableEditRef.current !== null);

  const isFailing = draft === 'failing' || draft === 'conflicted';
  const status = draft === 'unknown' ? null : saveStatus({
    isStoreFailing, isUploadFailing: isFailing, isEditing, isOnline,
    isStoring: isLocalSaving || isWaiting,
    isUnsent: draft !== 'sent',
  });

  const retry = () => {
    if (isStoreFailing) void failedSaves.retry();
    else if (draft === 'conflicted' && file && type) {
      offerLatestVersion(type, file.ids[0], {
        title: 'This file was changed by someone else',
        description: 'Your unsaved changes were not sent so nothing is overwritten.',
      });
    } else void syncDrafts();
  };
  return { status: useHeldStatus(status), isStoreFailing, retry };
}

/** Shows "Saving" for at least a moment. */
function useHeldStatus(status: SaveStatus | null): SaveStatus | null {
  const [shown, setShown] = useState(status);
  const sinceRef = useRef(0);
  useEffect(() => {
    if (status === shown) return;
    const show = () => { sinceRef.current = Date.now(); setShown(status); };
    const wait = holdFor(shown, status, Date.now() - sinceRef.current);
    if (wait === 0) return show();
    const timer = setTimeout(show, wait);
    return () => clearTimeout(timer);
  }, [status, shown]);
  // A file that is not known yet says nothing, whatever the one before it said.
  return status === null ? null : shown ?? status;
}
