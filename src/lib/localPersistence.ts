/**
 * Local Persistence Utility using Native IndexedDB
 * Handles autosave drafts for ERD, Notes, Flowcharts, and Drawings.
 */

const DB_NAME = 'erd-builder-pro-db';
const LEGACY_DRAFT_STORE = 'drafts';
// Drafts are keyed by their owner too (CLD-012): a draft made by account A is never sent, replaced or
// cleared while account B is signed in, and comes back when A signs in again.
const STORE_NAME = 'owned_drafts';
const DB_VERSION = 3;

import { DraftType } from '../types';
import { draftChain, draftLineage, nextDraftTime, type DraftBase } from './draft-lineage';
import { forgetUpload, forgetUploads } from './draft-uploads';
import { beginDraftWrite, forgetDraftStates, isDraftUnsent, noteDraftState, noticeSentDrafts, resultOfDraft } from './unsent-drafts';

export interface Draft {
  id: string | number;
  type: DraftType;
  data: string;
  updated_at: number;
  sync_pending: boolean;
  /** Cloud/local user that made the draft; '' for drafts saved before owners existed or with no one signed in. */
  owner_user_id?: string;
  /** Server version this content is based on (BUG-185); null or absent when unknown, as in drafts saved before it. */
  base_version?: number | null;
  /** `updated_at` of the first draft in this unbroken series of saves; see `draftLineage`. */
  chain?: number;
}

let currentOwner = '';

/** Called by the auth state: drafts are read and written for this user from now on. */
export function setDraftOwner(userId: string | null | undefined): void {
  currentOwner = userId ? String(userId) : '';
}

/** The user that drafts are written for now; empty for a guest and after signing out. */
export const getDraftOwner = (): string => currentOwner;

/** A draft is usable by its owner, and by anyone when it has no owner (made before CLD-012). */
export function draftBelongsTo(draft: Pick<Draft, 'owner_user_id'>, owner: string): boolean {
  return !draft.owner_user_id || draft.owner_user_id === owner;
}

type DraftKey = [string, Draft['type'], string | number];

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

class LocalPersistence {
  private db: IDBDatabase | null = null;

  async init(): Promise<IDBDatabase> {
    if (this.db) return this.db;

    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const owned = db.createObjectStore(STORE_NAME, { keyPath: ['owner_user_id', 'type', 'id'] });
          if (db.objectStoreNames.contains(LEGACY_DRAFT_STORE)) {
            // Older drafts have no owner: keep them as unowned so they still sync for whoever signs in, as before.
            const legacy = request.transaction!.objectStore(LEGACY_DRAFT_STORE);
            const cursorRequest = legacy.openCursor();
            cursorRequest.onsuccess = () => {
              const cursor = cursorRequest.result;
              if (cursor) {
                owned.put({ ...(cursor.value as Draft), owner_user_id: '' });
                cursor.continue();
              } else {
                db.deleteObjectStore(LEGACY_DRAFT_STORE);
              }
            };
          }
        }
        // Store for full resources (not just drafts)
        if (!db.objectStoreNames.contains('resources')) {
          const resourceStore = db.createObjectStore('resources', { keyPath: 'id' });
          resourceStore.createIndex('type', 'type', { unique: false });
        }
      };

      request.onsuccess = (event) => {
        this.db = (event.target as IDBOpenDBRequest).result;
        resolve(this.db);
      };

      request.onerror = (event) => {
        reject((event.target as IDBOpenDBRequest).error);
      };
    });
  }

  private keys(type: Draft['type'], id: string | number): DraftKey[] {
    return currentOwner ? [[currentOwner, type, id], ['', type, id]] : [['', type, id]];
  }

  /** The current user's draft, or an unowned one; never a draft of another account. */
  private async findDraft(store: IDBObjectStore, type: Draft['type'], id: string | number): Promise<Draft | null> {
    for (const key of this.keys(type, id)) {
      const draft = await requestResult(store.get(key)) as Draft | undefined;
      if (draft) return draft;
    }
    return null;
  }

  // --- Draft Management ---
  /** `base` is what the saving editor shows, so the upload can say which server version it was made from (BUG-185). */
  async saveDraft(type: Draft['type'], id: string | number, data: string, sync_pending = true, base?: DraftBase, updated_at = nextDraftTime()): Promise<void> {
    const owner = currentOwner;
    const before = isDraftUnsent(owner, type, id);
    // Before the write, so the file never counts as saved in between.
    const endWrite = beginDraftWrite(owner, type, id);
    const noteResult = resultOfDraft(owner, type, id);
    if (sync_pending) noteDraftState(owner, type, id, true);
    try {
      await this.writeDraft(type, id, data, sync_pending, base, updated_at);
    } catch (error) {
      if (before !== undefined) noteResult(before);
      throw error;
    } finally {
      endWrite();
    }
    if (!sync_pending) noteResult(false);
  }

  private async writeDraft(type: Draft['type'], id: string | number, data: string, sync_pending: boolean, base: DraftBase | undefined, updated_at: number): Promise<void> {
    const db = await this.init();
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const reads = this.keys(type, id).map((key) => requestResult(store.get(key)) as Promise<Draft | undefined>);
    // The content is written without waiting for the reads, so a page that is closing loses nothing.
    const draft: Draft = { id, type, data, updated_at, sync_pending, owner_user_id: currentOwner, ...draftLineage(null, base, updated_at) };
    store.put(draft);
    // Saving claims an unowned draft of the same file for the signed-in user.
    if (currentOwner) store.delete(['', type, id]);
    const stored = (await Promise.all(reads)).find(Boolean);
    const lineage = draftLineage(stored, base, updated_at);
    if (lineage.chain !== draft.chain) store.put({ ...draft, ...lineage });
    return transactionDone(transaction);
  }

  async getDraft(type: Draft['type'], id: string | number): Promise<Draft | null> {
    const db = await this.init();
    return this.findDraft(db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME), type, id);
  }

  /** Reads once whether this file still has something to send, for `isDraftUnsent`. A draft written meanwhile knows better. */
  async readDraftState(type: Draft['type'], id: string | number): Promise<void> {
    const owner = currentOwner;
    if (isDraftUnsent(owner, type, id) !== undefined) return;
    const isUnsent = await this.hasPendingSync(type, id);
    if (isDraftUnsent(owner, type, id) === undefined) noteDraftState(owner, type, id, isUnsent);
  }

  async clearDraft(type: Draft['type'], id: string | number): Promise<void> {
    return this.deleteDraft(type, id);
  }

  async hasPendingSync(type: Draft['type'], id: string | number): Promise<boolean> {
    const draft = await this.getDraft(type, id);
    return !!draft && draft.sync_pending;
  }

  /** Rewrites the stored draft with `change` when it is `sent`, or was edited on top of it. Any other draft stays. */
  private async continueDraft(sent: Draft, change: (stored: Draft, unchanged: boolean) => Draft): Promise<Draft | null> {
    const noteResult = resultOfDraft(currentOwner, sent.type, sent.id);
    const db = await this.init();
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const stored = await this.findDraft(store, sent.type, sent.id);
    if (!stored || draftChain(stored) !== draftChain(sent)) return null;
    const next = change(stored, stored.updated_at === sent.updated_at);
    store.put(next);
    await transactionDone(transaction);
    noteResult(next.sync_pending);
    return next;
  }

  /**
   * `sent` was uploaded and became `version` on the server. An edit made during the upload stays pending, now based on
   * that version. Returns whether nothing is left to send.
   */
  async markSynced(sent: Draft, version: number | null): Promise<boolean> {
    const draft = await this.continueDraft(sent, (stored, unchanged) => ({
      ...stored,
      base_version: version ?? stored.base_version,
      sync_pending: unchanged ? false : stored.sync_pending,
    }));
    return !!draft && !draft.sync_pending;
  }

  /** Bases a refused draft on a newer server version whose changes are already in `data`. */
  async rebaseDraft(sent: Draft, data: string, version: number): Promise<boolean> {
    return !!await this.continueDraft(sent, (stored, unchanged) => ({ ...stored, base_version: version, data: unchanged ? data : stored.data }));
  }

  /** Drops pending drafts of the signed-in user (and unowned ones) after a restore; other accounts' drafts stay. */
  async clearAllPendingSyncs(): Promise<void> {
    const db = await this.init();
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const request = transaction.objectStore(STORE_NAME).openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const draft = cursor.value as Draft;
      if (draft.sync_pending && draftBelongsTo(draft, currentOwner)) cursor.delete();
      cursor.continue();
    };
    await transactionDone(transaction);
    forgetUploads();
    forgetDraftStates();
  }

  async deleteDraft(type: Draft['type'], id: string | number): Promise<void> {
    const noteResult = resultOfDraft(currentOwner, type, id);
    const db = await this.init();
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    for (const key of this.keys(type, id)) store.delete(key);
    await transactionDone(transaction);
    for (const [owner_user_id] of this.keys(type, id)) forgetUpload({ type, id, owner_user_id });
    noteResult(false);
  }

  /** Pending drafts that may be sent with the current session: the user's own and unowned ones. */
  async getAllPendingSyncs(): Promise<Draft[]> {
    const db = await this.init();
    const owner = currentOwner;
    const noticeSent = noticeSentDrafts(owner);
    const all = await requestResult(db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll()) as Draft[];
    const pending = all.filter((draft) => draft.sync_pending && draftBelongsTo(draft, owner));
    noticeSent(pending);
    return pending;
  }

  // --- Resource Management (New for Guest Mode) ---
  async getAllResources(type: string): Promise<any[]> {
    const db = await this.init();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('resources', 'readonly');
      const store = transaction.objectStore('resources');
      const index = store.index('type');
      const request = index.getAll(type);

      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  }

  async getResource(id: string | number): Promise<any | null> {
    const db = await this.init();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('resources', 'readonly');
      const store = transaction.objectStore('resources');
      const request = store.get(id);

      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  }

  async saveResource(resource: any): Promise<void> {
    const db = await this.init();
    const transaction = db.transaction('resources', 'readwrite');
    transaction.objectStore('resources').put(resource);
    // Only the end of the transaction says that it is stored: a full storage can still refuse it after the request.
    return transactionDone(transaction);
  }

  async deleteResource(id: string | number): Promise<void> {
    const db = await this.init();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('resources', 'readwrite');
      const store = transaction.objectStore('resources');
      const request = store.delete(id);

      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }
}

export const localPersistence = new LocalPersistence();
