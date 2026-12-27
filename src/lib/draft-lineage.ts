import type { Draft } from './localPersistence';

/** What an editor has on screen: the server version it was loaded from, or the draft it was read from or last saved as. */
export interface DraftBase {
  version: number | null;
  /** `updated_at` of that draft; null while the editor shows the server's content unchanged. */
  draftAt: number | null;
}

type Lineage = Pick<Draft, 'base_version' | 'chain'>;

/** The first draft of an unbroken series of saves names the series; a draft saved before BUG-185 names its own. */
export const draftChain = (draft: Pick<Draft, 'chain' | 'updated_at'>): number => draft.chain ?? draft.updated_at;

/**
 * Which server version a new draft is based on (BUG-185). A save on top of the stored draft continues it, so it also
 * follows the version that draft got when it was uploaded meanwhile. Any other save is based on what its own editor
 * loaded: never on a version this browser merely read, or that another tab, pane or device has saved since.
 */
export function draftLineage(stored: Draft | null | undefined, base: DraftBase | undefined, updatedAt: number): Lineage {
  if (stored && base?.draftAt != null && stored.updated_at === base.draftAt) {
    return { base_version: stored.base_version ?? null, chain: draftChain(stored) };
  }
  return { base_version: base?.version ?? null, chain: updatedAt };
}

let lastDraftTime = 0;
/** The time of a new draft. Unique in this tab, because `updated_at` also tells two drafts of one file apart. */
export const nextDraftTime = (): number => (lastDraftTime = Math.max(Date.now(), lastDraftTime + 1));
