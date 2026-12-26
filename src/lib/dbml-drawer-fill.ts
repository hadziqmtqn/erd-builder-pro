/**
 * When the ERD DBML drawer fills its editor by itself (BUG-111). A draft the user has edited, including one they
 * emptied on purpose to write new DBML, is never replaced: only a fresh diagram or an untouched editor is filled.
 */

/** Load the diagram's saved DBML source into the editor. */
export function shouldLoadSavedDbml({ diagramChanged, draftDirty }: { diagramChanged: boolean; draftDirty: boolean }): boolean {
  return diagramChanged || !draftDirty;
}

/**
 * Generate DBML from the canvas while the user has not edited the editor and it is empty or holds text that cannot be
 * read: a function default that older versions saved without backticks, or the SQL an ERD was made from.
 */
export function shouldFillDbmlFromCanvas({ open, tableCount, content, draftDirty, isReadable }: {
  open: boolean;
  tableCount: number;
  content: string;
  draftDirty: boolean;
  /** Parses the whole text, so it is asked last. */
  isReadable: (content: string) => boolean;
}): boolean {
  return open && tableCount > 0 && !draftDirty && (!content.trim() || !isReadable(content));
}
