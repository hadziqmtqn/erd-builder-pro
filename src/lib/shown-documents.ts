import { DraftType } from '../types';
import { localPersistence, type Draft } from './localPersistence';
import { nextDraftTime, type DraftBase } from './draft-lineage';
import { documentVersionKey, followRenames } from './diagramVersioning';

/** The version of a loaded file; the server stores 0 as null for old files. Null when the response carries none. */
export function documentVersion(document: { version?: unknown; _version?: unknown } | null | undefined): number | null {
  const value = document?.version !== undefined ? document.version : document?._version;
  if (value === undefined) return null;
  const version = Number(value ?? 0);
  return Number.isInteger(version) ? version : null;
}

/**
 * The files one editor workspace shows, with the version each came from (BUG-185). Every page, split-view pane and tab
 * keeps its own, because each can show another state of the same file. A save says which version it is based on, so the
 * server refuses it when someone else saved in between. Loaders call `showServer` or `showDraft` only for content they
 * really put on screen; reading a file for anything else must not call them.
 */
export class ShownDocuments {
  private readonly shown = new Map<string, DraftBase>();
  /** Called when loaded content takes the place of what the editor showed. */
  onReplaced: (type: DraftType, id: string | number) => void = () => {};
  private readonly key = (type: DraftType, id: string | number) => `${type}:${id}`;

  showServer(type: DraftType, id: string | number, document: Parameters<typeof documentVersion>[0]): void {
    this.shown.set(this.key(type, id), { version: documentVersion(document), draftAt: null });
    this.onReplaced(type, id);
  }

  showDraft(type: DraftType, id: string | number, draft: Pick<Draft, 'base_version' | 'updated_at'>): void {
    this.shown.set(this.key(type, id), { version: draft.base_version ?? null, draftAt: draft.updated_at });
    this.onReplaced(type, id);
  }

  /** Saves this editor's content as the file's draft, based on what the editor shows. */
  async save(type: DraftType, id: string | number, data: string, syncPending: boolean): Promise<void> {
    const key = this.key(type, id);
    const base = this.shown.get(key);
    const draftAt = nextDraftTime();
    // Set before the write, so a second save that starts meanwhile continues this one.
    this.shown.set(key, { version: base?.version ?? null, draftAt });
    try {
      await localPersistence.saveDraft(type, id, data, syncPending, base, draftAt);
    } catch (error) {
      if (base && this.shown.get(key)?.draftAt === draftAt) this.shown.set(key, base);
      throw error;
    }
  }

  /** The version on screen, this editor's own uploaded saves included; null when unknown. */
  async version(type: DraftType, id: string | number): Promise<number | null> {
    const base = this.shown.get(this.key(type, id));
    if (!base) return null;
    if (base.draftAt === null) return base.version;
    const draft = await localPersistence.getDraft(type, id);
    return draft?.updated_at === base.draftAt ? draft.base_version ?? null : base.version;
  }

  /**
   * Deletes a draft that was uploaded. An editor that shows it shows the server version it became, so an edit made next is
   * based on that version and not on the one before the upload (BUG-191). A newer save of this editor stays.
   */
  async dropUploaded(type: DraftType, id: string | number, draft: Pick<Draft, 'base_version' | 'updated_at'>): Promise<void> {
    const key = this.key(type, id);
    const draftAt = this.shown.get(key)?.draftAt ?? 0;
    if (draftAt > draft.updated_at) return;
    if (draftAt === draft.updated_at) this.shown.set(key, { version: draft.base_version ?? null, draftAt: null });
    await localPersistence.deleteDraft(type, id);
  }

  /** How many versions a loaded file is ahead of the one on screen, not counting this browser's own renames; 0 when either is unknown. */
  async versionsAhead(type: DraftType, id: string | number, document: Parameters<typeof documentVersion>[0]): Promise<number> {
    const loaded = documentVersion(document);
    const onScreen = await this.version(type, id);
    return loaded === null || onScreen === null ? 0 : loaded - await followRenames(documentVersionKey(type, id), onScreen);
  }
}
