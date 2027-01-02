import { useMemo, useRef } from 'react';
import type { Edge } from '@xyflow/react';
import type { FlowchartSymbol } from '@/lib/flowchart-links';

interface StyledFlowchartParams {
  nodes: FlowchartSymbol[];
  edges: Edge[];
  focus: { symbols: Set<string>; connectors: Set<string> } | null;
  /** The symbols that are marked with Shift+drag or as a group. */
  isMarked: (id: string) => boolean;
  /** The symbol in the panel. React Flow does not know about it, or dragging another symbol would move this one too. */
  openId: string | null;
  canComment: boolean;
  isReadOnly: boolean;
}

interface Look { selected: boolean; isOpen: boolean; className?: string; canComment: boolean; isReadOnly: boolean }

const emphasise = (marker: Edge['markerEnd']) => marker && typeof marker !== 'string' ? { ...marker, color: 'var(--edge-selected)' } : marker;

/** The symbols and connectors as they are drawn. A drag makes a new object only for the symbol that moves. */
export function useStyledFlowchart({ nodes, edges, focus, isMarked, openId, canComment, isReadOnly }: StyledFlowchartParams) {
  const cacheRef = useRef(new Map<string, { node: FlowchartSymbol; look: Look; styled: FlowchartSymbol }>());
  const styledNodes = useMemo(() => {
    const cache = cacheRef.current;
    const next: typeof cache = new Map();
    const result = nodes.map(node => {
      const look: Look = { selected: isMarked(node.id), isOpen: node.id === openId, className: focus?.symbols.has(node.id) ? 'flowchart-node-focus' : undefined, canComment, isReadOnly };
      const hit = cache.get(node.id);
      const isSame = hit && hit.node === node && (Object.keys(look) as (keyof Look)[]).every(key => hit.look[key] === look[key]);
      const styled = isSame ? hit.styled
        : { ...node, selected: look.selected, className: look.className, data: { ...node.data, _commentsEnabled: canComment, _readOnly: isReadOnly, _isOpen: look.isOpen } };
      next.set(node.id, { node, look, styled });
      return styled;
    });
    cacheRef.current = next;
    return result;
  }, [nodes, focus, isMarked, openId, canComment, isReadOnly]);

  const active = focus?.connectors;
  const styledEdges = useMemo(() => !active?.size ? edges : edges.map(edge => active.has(edge.id) ? {
    ...edge, zIndex: 1, className: 'edge-animated-active',
    style: { ...edge.style, stroke: 'var(--edge-selected)', strokeWidth: 2.25 },
    markerStart: emphasise(edge.markerStart), markerEnd: emphasise(edge.markerEnd),
  } : edge), [edges, active]);
  return { styledNodes, styledEdges };
}
