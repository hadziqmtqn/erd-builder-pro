import type { Edge, Node } from '@xyflow/react';
import PropertiesPanel from '@/components/PropertiesPanel';
import { useWorkspace } from '@/providers/WorkspaceProvider';
import type { RefusedName } from '@/hooks/useEditingEntity';
import type { Entity } from '@/types';
import { TableEditorHeader } from './table-editor/TableEditorHeader';
import { TableRelationships } from './TableRelationships';

interface ERDTablePopoverProps {
  entity: Entity;
  nodes?: Node<Entity>[];
  edges?: Edge[];
  onClose: () => void;
  onBackToExplorer: () => void;
  onOpenRelationship?: (edgeId: string) => void;
  onOpenColumn?: (columnId: string | null) => void;
  onComment?: () => void;
  onDuplicate?: () => void;
  onCopySql?: () => void;
  refusedName?: RefusedName | null;
  onEditAgain?: (refused: RefusedName) => void;
  /** Before ERD-014.3 the editor floated next to its table, or was pinned. Neither does anything now. */
  floating?: null;
  onTogglePin?: () => void;
}

/** The editor of one table, in the panel of its ERD. */
export function ERDTablePopover({
  entity, nodes = [], edges = [], onClose, onBackToExplorer, onOpenRelationship = () => {}, onOpenColumn, onComment, onDuplicate, onCopySql, refusedName, onEditAgain,
}: ERDTablePopoverProps) {
  const { handleEntityUpdate, waitingTableEditRef, deleteEntity, setSelectedNodeId } = useWorkspace();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PropertiesPanel
        key={entity.id}
        selectedEntity={entity}
        onUpdateEntity={handleEntityUpdate}
        waitingEditRef={waitingTableEditRef}
        onDeleteEntity={(id) => {
          deleteEntity(id);
          setSelectedNodeId(null);
          onBackToExplorer();
        }}
        renderHeader={({ table, onDelete, onKeysFirst }) => (
          <TableEditorHeader
            name={table.name} back={{ label: 'Back to tables', onClick: onBackToExplorer }} onClose={onClose}
            onComment={onComment} onDuplicate={onDuplicate} onCopySql={onCopySql} onKeysFirst={onKeysFirst} onDelete={onDelete}
          />
        )}
        relationships={<TableRelationships tableId={entity.id} nodes={nodes} edges={edges} onOpen={onOpenRelationship} />}
        onOpenColumn={onOpenColumn}
        refusedName={refusedName}
        onEditAgain={onEditAgain}
      />
    </div>
  );
}
