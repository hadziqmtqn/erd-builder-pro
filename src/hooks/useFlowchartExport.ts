import { useEffect, useMemo, useRef, useState } from 'react';
import type { Edge } from '@xyflow/react';
import { toast } from 'sonner';
import { groupMembers, groupTitles, type FlowchartSymbol } from '@/lib/flowchart-links';
import { useWorkspace } from '@/providers/WorkspaceContext';
import type { FlowchartContent } from './useFlowchartContent';

const fileName = (title: string | undefined, group?: string) => {
  const base = title?.replace(/[^a-zA-Z0-9_-]/g, '_') || 'flowchart';
  return group ? `${base}-${group}` : base;
};

/** Gives the Export menu of the file row what it needs, and keeps the preview that it opens. */
export function useFlowchartExport({ nodes, nodesRef, edgesRef }: FlowchartContent, title: string | undefined, isEnabled: boolean) {
  const { setFlowchartExportHandler } = useWorkspace();
  const [preview, setPreview] = useState<{ nodes: FlowchartSymbol[]; edges: Edge[]; filename: string } | null>(null);
  const titleRef = useRef(title);
  titleRef.current = title;
  // A plain text, so that a drag does not register the menu again.
  const titles = JSON.stringify(groupTitles(nodes));
  const groups = useMemo<string[]>(() => JSON.parse(titles), [titles]);

  useEffect(() => {
    if (!isEnabled) return;
    const open = (shown: FlowchartSymbol[], edges: Edge[], group?: string) => shown.length === 0
      ? void toast.error(group ? `No nodes found in group "${group}"` : 'No nodes to export')
      : setPreview({ nodes: shown, edges, filename: fileName(titleRef.current, group) });
    setFlowchartExportHandler({
      groups,
      exportAll: () => open(nodesRef.current, edgesRef.current),
      exportGroup: group => {
        const members = groupMembers(nodesRef.current, edgesRef.current, group);
        open(nodesRef.current.filter(({ id }) => members.has(id)), edgesRef.current.filter(({ source, target }) => members.has(source) && members.has(target)), group);
      },
    });
    return () => setFlowchartExportHandler(null);
  }, [isEnabled, groups, nodesRef, edgesRef, setFlowchartExportHandler]);

  return { groups, preview, close: () => setPreview(null) };
}
