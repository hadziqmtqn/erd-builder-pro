export interface RelationshipModalContext {
  selectedEdgeId: string | null;
  /** Entity type of the focused file, or null when no file is open. */
  entityType: string | null | undefined;
  canEditActiveDocument: boolean;
  activeDiagramIsProductionDb: boolean;
}

/**
 * The app-wide Relationship Properties modal serves read-only and production-database diagrams.
 * An editable diagram edits relationships in its Explorer (ERD-004), a DB Client view opens its
 * own modal, and other file types have no relationships. A selection left over from a diagram must
 * therefore not open this modal over any other file (BUG-128).
 */
export function shouldOpenRelationshipModal({
  selectedEdgeId,
  entityType,
  canEditActiveDocument,
  activeDiagramIsProductionDb,
}: RelationshipModalContext): boolean {
  if (!selectedEdgeId || entityType !== 'diagram') return false;
  return !canEditActiveDocument || activeDiagramIsProductionDb;
}
