import type { Edge, Node } from '@xyflow/react';
import { toast } from 'sonner';
import type { useERDPanels } from '@/hooks/useERDPanels';
import type { ERDPanelPlace } from '@/hooks/useERDPanelPlace';
import { tableCode } from '@/lib/export-formats';
import type { Entity } from '@/types';
import { ERDPanel } from './ERDPanel';
import { ERDPanelList } from './ERDPanelList';
import { ERDTablePopover } from './ERDTablePopover';
import { RelationshipEditor, type RelationshipActions } from './RelationshipEditor';

interface ERDPanelContentProps {
  panels: ReturnType<typeof useERDPanels>;
  place: ERDPanelPlace;
  nodes: Node<Entity>[];
  edges: Edge[];
  canEdit: boolean;
  /** Points at a table and brings it in sight. */
  onShowTable: (id: string) => void;
  onPointAtTable?: (id: string, isOver: boolean) => void;
  onDuplicateTable: (id: string) => void;
  onCommentOnTable?: (id: string) => void;
  /** Relationships of a file that cannot be changed open in their own window. */
  onViewRelationship: (id: string) => void;
  relationshipActions: RelationshipActions;
}

async function copySql(table: Entity) {
  try {
    await navigator.clipboard.writeText(tableCode('mysql', table));
    toast.success('Copied as SQL', { description: 'This is MySQL. The Code tab has the other formats.' });
  } catch {
    toast.error('Could not copy the code', { description: 'Your browser did not allow it. Copy it from the Code tab.' });
  }
}

/** The one panel of an ERD: its list, or the editor of a table or a relationship. */
export function ERDPanelContent({ panels, place, nodes, edges, canEdit, onShowTable, onPointAtTable, onDuplicateTable, onCommentOnTable, onViewRelationship, relationshipActions }: ERDPanelContentProps) {
  const { selectedTable: table, selectedEdge: edge } = panels;
  return (
    <ERDPanel label={table ? 'Table editor' : edge ? 'Relationship editor' : 'Tables and relationships'} place={place} panelRef={panels.panelRef}>
      {table ? (
        <ERDTablePopover
          entity={table} nodes={nodes} edges={edges}
          onClose={panels.closePanel} onBackToExplorer={() => panels.openList('tables')}
          onOpenRelationship={panels.openRelationship} onOpenColumn={panels.setOpenColumnId}
          onComment={onCommentOnTable && (() => onCommentOnTable(table.id))}
          onDuplicate={() => onDuplicateTable(table.id)}
          onCopySql={() => void copySql(table)}
          refusedName={panels.refusedName} onEditAgain={panels.editAgain}
        />
      ) : edge ? (
        <RelationshipEditor
          key={edge.id} edge={edge} nodes={nodes} actions={relationshipActions}
          onOpenTable={panels.editTable} onBack={() => panels.openList('relationships')} onClose={panels.closePanel}
        />
      ) : (
        <ERDPanelList
          nodes={nodes} edges={edges} tab={panels.tab} onTabChange={panels.setTab} search={panels.search} onSearchChange={panels.setSearch}
          activeId={panels.pointedId} onShow={onShowTable} onPoint={onPointAtTable} onEdit={canEdit ? panels.editTable : undefined}
          onOpenRelationship={canEdit ? panels.openRelationship : onViewRelationship} onClose={panels.closePanel}
        />
      )}
    </ERDPanel>
  );
}
