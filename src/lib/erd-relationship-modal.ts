export interface RelationshipModalContext {
  selectedEdgeId: string | null;
  /** Entity type of the focused file, or null when no file is open. */
  entityType: string | null | undefined;
  canEditActiveDocument: boolean;
  activeDiagramIsProductionDb: boolean;
}

/**
 * The app-wide Relationship Properties modal serves read-only diagrams, production-database
 * diagrams and DB Client views. An editable diagram edits relationships in its Explorer (ERD-004),
 * and any other file type has no relationships, so a selection left over from a diagram must not
 * open the modal there (BUG-128).
 */
export function shouldOpenRelationshipModal({
  selectedEdgeId,
  entityType,
  canEditActiveDocument,
  activeDiagramIsProductionDb,
}: RelationshipModalContext): boolean {
  if (!selectedEdgeId) return false;
  if (entityType === 'dbClient') return true;
  if (entityType !== 'diagram') return false;
  return !canEditActiveDocument || activeDiagramIsProductionDb;
}
