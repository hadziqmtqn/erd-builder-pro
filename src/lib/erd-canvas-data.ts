import type { Edge, Node } from '@xyflow/react';
import type { Diagram, Entity } from '../types';
import { withoutNarrowedIndexes } from './dbml-expression-indexes';
import { markForeignKeyColumns } from './erd-foreign-keys';

/** Fix double "col-" prefix from buggy parseSQLToERD output.
 *  Works for any column ID format: "col-xxx", UUID, etc. */
function fixDoubleColPrefix(h: string | null | undefined): string | null | undefined {
  if (!h) return h;
  return h.replace(/^col-col-/, 'col-');
}

/** Canvas nodes and edges for a diagram as the API returns it; the editor and public links share it. */
export function erdCanvasFromDiagram(diagram: Pick<Diagram, 'entities' | 'relationships' | 'dbml_source' | 'dbmlSource'>): { nodes: Node<Entity>[]; edges: Edge[] } {
  const flowNodes: Node<Entity>[] = diagram.entities.map(e => {
    return {
      id: e.id,
      type: 'entity',
      position: { x: e.x, y: e.y },
      data: e,
    };
  });

  const flowEdges: Edge[] = diagram.relationships.map(r => {
    const sourceEntity = diagram.entities.find(e => e.id === r.source_entity_id);
    const targetEntity = diagram.entities.find(e => e.id === r.target_entity_id);
    
    // Always recalculate handles from positions — ignore stored suffix
    let sHandle = fixDoubleColPrefix(r.source_handle);
    let tHandle = fixDoubleColPrefix(r.target_handle);

    if (sourceEntity && targetEntity) {
      const sx = Number(sourceEntity.x) || 0;
      const tx = Number(targetEntity.x) || 0;
      // Strip col- prefix AND any stale -source/-target suffix from stored column IDs
      const colS = (r.source_column_id || '').replace(/^col-/, '').replace(/-(source|target)(-(l|r))?$/, '');
      const colT = (r.target_column_id || '').replace(/^col-/, '').replace(/-(source|target)(-(l|r))?$/, '');
      sHandle = colS ? (sx < tx ? `col-${colS}-source` : `col-${colS}-source-l`) : sHandle;
      tHandle = colT ? (sx < tx ? `col-${colT}-target` : `col-${colT}-target-r`) : tHandle;
    }

    const fallbackSrc = (r.source_column_id || '').replace(/^col-/, '').replace(/-(source|target)(-(l|r))?$/, '');
    const fallbackTgt = (r.target_column_id || '').replace(/^col-/, '').replace(/-(source|target)(-(l|r))?$/, '');

    return {
      id: r.id,
      source: r.source_entity_id,
      target: r.target_entity_id,
      sourceHandle: sHandle || (fallbackSrc ? `col-${fallbackSrc}-source` : undefined),
      targetHandle: tHandle || (fallbackTgt ? `col-${fallbackTgt}-target` : undefined),
      label: r.label,
      data: {
        on_delete: r.on_delete ?? (r as any).onDelete,
        on_update: r.on_update ?? (r as any).onUpdate,
        constraint_name: r.constraint_name ?? (r as any).constraintName,
      },
      type: 'smoothstep',
      animated: false,
    };
  });

  const nodes = withoutNarrowedIndexes(flowNodes, diagram.dbml_source ?? diagram.dbmlSource ?? '');
  return { nodes: markForeignKeyColumns(nodes, flowEdges), edges: flowEdges };
}
