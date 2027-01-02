import { useCallback, useMemo, useState } from 'react';
import type { Edge, NodeChange } from '@xyflow/react';
import { applySelectChanges } from '@/lib/flowchart-canvas';
import { groupMembers, symbolRect, type FlowchartSymbol } from '@/lib/flowchart-links';

const GROUP_MARGIN = 14;

/** The symbols that move and are deleted together: the ones inside a Shift+drag, or a group from the More tools menu. */
export function useFlowchartMarks(nodes: FlowchartSymbol[], edges: Edge[]) {
  const [boxIds, setBoxIds] = useState<string[]>([]);
  const [group, setGroup] = useState<string | null>(null);
  const members = useMemo(() => group === null ? null : groupMembers(nodes, edges, group), [group, nodes, edges]);

  const onSelect = useCallback((changes: NodeChange<FlowchartSymbol>[]) => {
    const selects = changes.filter(change => change.type === 'select');
    if (selects.length > 0) setBoxIds(ids => applySelectChanges(ids, selects));
  }, []);
  const clear = useCallback(() => { setBoxIds(ids => ids.length > 0 ? [] : ids); setGroup(null); }, []);
  const markGroup = useCallback((title: string) => { setBoxIds([]); setGroup(title); }, []);

  const isMarked = useCallback((id: string) => boxIds.includes(id) || Boolean(members?.has(id)), [boxIds, members]);
  /** Around the group that is being moved. */
  const frame = useMemo(() => {
    const rects = members ? nodes.filter(({ id }) => members.has(id)).map(symbolRect) : [];
    if (rects.length === 0) return null;
    const x = Math.min(...rects.map(rect => rect.x)) - GROUP_MARGIN, y = Math.min(...rects.map(rect => rect.y)) - GROUP_MARGIN;
    return {
      x, y,
      width: Math.max(...rects.map(rect => rect.x + rect.width)) + GROUP_MARGIN - x,
      height: Math.max(...rects.map(rect => rect.y + rect.height)) + GROUP_MARGIN - y,
    };
  }, [members, nodes]);
  const ids = useMemo(() => nodes.filter(({ id }) => isMarked(id)).map(({ id }) => id), [nodes, isMarked]);
  return { ids, boxIds, isMarked, frame, onSelect, markGroup, clear };
}
