import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DraftType } from '../types';
import { fakeIndexedDB } from './__tests__/fake-indexed-db';
import { isUploadConflicted, isUploadFailing, noteConflictedUpload, noteFailedUpload } from './draft-uploads';
import { localPersistence } from './localPersistence';
import { draftSignal, forgetDraftStates, isDraftUnsent, noteDraftState } from './unsent-drafts';

const browser = fakeIndexedDB();
const ID = 'n1';
const file = { type: DraftType.NOTES, id: ID, owner_user_id: '' };
const save = (data: string) => localPersistence.saveDraft(DraftType.NOTES, ID, data);
const draft = async () => (await localPersistence.getDraft(DraftType.NOTES, ID))!;
const isUnsent = () => isDraftUnsent('', DraftType.NOTES, ID);

beforeEach(() => { browser.clear(); forgetDraftStates(); vi.stubGlobal('indexedDB', browser); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('ERD-014.2 what is known about the draft of a file', () => {
  it('a dropped draft takes its conflict along, so the next edit counts as saving', async () => {
    await save('mine');
    noteConflictedUpload(await draft());
    await localPersistence.deleteDraft(DraftType.NOTES, ID);
    await save('on top of the latest version');
    expect([isUnsent(), isUploadConflicted(file)]).toEqual([true, false]);
  });

  it('a dropped draft takes its failed upload along', async () => {
    await save('mine');
    noteFailedUpload(await draft(), true);
    await localPersistence.deleteDraft(DraftType.NOTES, ID);
    expect(isUploadFailing(file)).toBe(false);
  });

  it('notices that another tab has sent the draft', async () => {
    noteDraftState('', DraftType.NOTES, ID, true);
    expect(await localPersistence.getAllPendingSyncs()).toEqual([]);
    expect(isUnsent()).toBe(false);
  });

  it('leaves a draft that still waits, and one that is written meanwhile', async () => {
    await save('mine');
    await localPersistence.getAllPendingSyncs();
    expect(isUnsent()).toBe(true);

    await localPersistence.markSynced(await draft(), 2);
    const reading = localPersistence.getAllPendingSyncs();
    const writing = save('newer');
    await reading;
    expect(isUnsent()).toBe(true);
    await writing;
    expect(isUnsent()).toBe(true);
  });

  it.each([
    ['an upload is marked', async () => { await localPersistence.markSynced(await draft(), 2); }],
    ['the old draft is deleted', () => localPersistence.deleteDraft(DraftType.NOTES, ID)],
  ])('an edit that is saved while %s still has to be sent', async (_what, finish) => {
    await save('first');
    const states: (boolean | undefined)[] = [];
    const stop = draftSignal.subscribe(() => states.push(isUnsent()));
    const finishing = finish();
    await new Promise(resolve => setImmediate(resolve));
    const writing = save('second');
    await Promise.all([finishing, writing]);
    stop();
    expect(states).not.toContain(false);
    expect(isUnsent()).toBe(true);
    expect((await draft()).data).toBe('second');
  });

  it('leaves a draft whose write began before the read', async () => {
    const writing = save('mine');
    const reading = localPersistence.getAllPendingSyncs();
    expect(isUnsent()).toBe(true);
    await Promise.all([writing, reading]);
    expect(isUnsent()).toBe(true);
  });
});
