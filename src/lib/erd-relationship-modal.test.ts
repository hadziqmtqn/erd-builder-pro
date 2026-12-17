import { describe, expect, it } from 'vitest';
import { shouldOpenRelationshipModal } from './erd-relationship-modal';

const base = {
  selectedEdgeId: 'edge-1',
  entityType: 'diagram',
  canEditActiveDocument: true,
  activeDiagramIsProductionDb: false,
};

describe('shouldOpenRelationshipModal', () => {
  it('stays closed without a selected relationship', () => {
    expect(shouldOpenRelationshipModal({ ...base, selectedEdgeId: null, canEditActiveDocument: false })).toBe(false);
  });

  it('stays closed in an editable diagram, which edits relationships in its Explorer', () => {
    expect(shouldOpenRelationshipModal(base)).toBe(false);
  });

  it('opens for a read-only diagram', () => {
    expect(shouldOpenRelationshipModal({ ...base, canEditActiveDocument: false })).toBe(true);
  });

  it('opens for a production-database diagram', () => {
    expect(shouldOpenRelationshipModal({ ...base, activeDiagramIsProductionDb: true })).toBe(true);
  });

  it('opens for a DB Client view', () => {
    expect(shouldOpenRelationshipModal({ ...base, entityType: 'dbClient' })).toBe(true);
  });

  it.each(['flowchart', 'note', 'drawing', null, undefined])(
    'stays closed after switching from a diagram to %s with a relationship still selected (BUG-128)',
    (entityType) => {
      expect(shouldOpenRelationshipModal({ ...base, entityType })).toBe(false);
      expect(shouldOpenRelationshipModal({ ...base, entityType, canEditActiveDocument: false })).toBe(false);
    },
  );
});
