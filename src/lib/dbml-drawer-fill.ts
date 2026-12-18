/**
 * When the ERD DBML drawer fills its editor by itself (BUG-111). A draft the user has edited, including one they
 * emptied on purpose to write new DBML, is never replaced: only a fresh diagram or an untouched editor is filled.
 */

/** Load the diagram's saved DBML source into the editor. */
export function shouldLoadSavedDbml({ diagramChanged, draftDirty }: { diagramChanged: boolean; draftDirty: boolean }): boolean {
  return diagramChanged || !draftDirty;
}

/** Generate DBML from the canvas: once, while the editor is empty and the user has not edited it. */
export function shouldFillDbmlFromCanvas({ open, tableCount, content, draftDirty }: {
  open: boolean;
  tableCount: number;
  content: string;
  draftDirty: boolean;
}): boolean {
  return open && tableCount > 0 && !content.trim() && !draftDirty;
}
