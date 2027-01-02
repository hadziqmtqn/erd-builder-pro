/** What the file row says about the changes of one open file. */
export type SaveStatus = 'saved' | 'saving' | 'editing' | 'failed' | 'offline';

export interface SaveFacts {
  /** The browser itself could not store the newest edit, so only this tab has it. */
  isStoreFailing: boolean;
  /** The server did not take the newest draft, or someone else saved first. */
  isUploadFailing: boolean;
  /** Text stands in a field of the table editor that was not left yet, so nothing is sent. */
  isEditing: boolean;
  /** An edit waits for a timer, or is being stored in the browser. */
  isStoring: boolean;
  /** The draft still has to go to the server. */
  isUnsent: boolean;
  isOnline: boolean;
}

/** "Saved" is the answer only when nothing waits any more. */
export function saveStatus(facts: SaveFacts): SaveStatus {
  if (facts.isStoreFailing) return 'failed';
  if (!facts.isOnline && facts.isUnsent) return 'offline';
  if (facts.isUploadFailing && facts.isUnsent) return 'failed';
  if (facts.isEditing) return 'editing';
  return facts.isStoring || facts.isUnsent ? 'saving' : 'saved';
}

/** "Saving" stays this long, so that a quick save does not flash. */
export const SAVING_MIN_MS = 600;
/** How much longer `shown` has to stay before `next` may take its place. A failure never waits. */
export const holdFor = (shown: SaveStatus | null, next: SaveStatus | null, shownForMs: number): number =>
  shown === 'saving' && next === 'saved' ? Math.max(0, SAVING_MIN_MS - shownForMs) : 0;
