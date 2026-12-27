import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DraftType } from '../types';
import { fakeIndexedDB } from './__tests__/fake-indexed-db';
import { localPersistence } from './localPersistence';
import { documentVersion, ShownDocuments } from './shown-documents';

const browser = fakeIndexedDB();
const draft = async () => (await localPersistence.getDraft(DraftType.ERD, 'e1'))!;

beforeEach(() => { browser.clear(); vi.stubGlobal('indexedDB', browser); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('what an editor shows (BUG-185)', () => {
  it('reads the version of a loaded file, and 0 for a file from before versions', () => {
    expect([{ version: 4 }, { _version: 3 }, { version: null }, {}, null].map(documentVersion)).toEqual([4, 3, 0, null, null]);
  });

  it('bases an edit made during an upload on the uploaded version', async () => {
    const shown = new ShownDocuments();
    shown.showServer(DraftType.ERD, 'e1', { version: 1 });
    await shown.save(DraftType.ERD, 'e1', 'one', true);
    const sent = await draft();
    await shown.save(DraftType.ERD, 'e1', 'two', true);
    expect(await localPersistence.markSynced(sent, 2)).toBe(false);
    expect(await draft()).toMatchObject({ data: 'two', base_version: 2, sync_pending: true });
    expect(await shown.version(DraftType.ERD, 'e1')).toBe(2);
  });

  it('leaves another editor\'s newer draft alone when an upload is answered', async () => {
    const [page, pane] = [new ShownDocuments(), new ShownDocuments()];
    for (const editor of [page, pane]) editor.showServer(DraftType.ERD, 'e1', { version: 1 });
    await page.save(DraftType.ERD, 'e1', 'page', true);
    const sent = await draft();
    await pane.save(DraftType.ERD, 'e1', 'pane', true);
    expect(await localPersistence.markSynced(sent, 2)).toBe(false);
    expect(await localPersistence.rebaseDraft(sent, 'merged', 2)).toBe(false);
    expect(await draft()).toMatchObject({ data: 'pane', base_version: 1, sync_pending: true });
  });

  it('still knows the version on screen when a save could not be stored', async () => {
    const shown = new ShownDocuments();
    shown.showServer(DraftType.ERD, 'e1', { version: 3 });
    vi.spyOn(localPersistence, 'saveDraft').mockRejectedValueOnce(new Error('No space left'));
    await expect(shown.save(DraftType.ERD, 'e1', 'one', true)).rejects.toThrow('No space left');
    expect(await shown.version(DraftType.ERD, 'e1')).toBe(3);
  });
});
