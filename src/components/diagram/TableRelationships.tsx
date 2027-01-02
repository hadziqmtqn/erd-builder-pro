import { useMemo } from 'react';
import type { Edge, Node } from '@xyflow/react';
import { Spline } from 'lucide-react';
import { CutName } from '@/components/ui/cut-name';
import { buildERDRelationshipRows } from '@/lib/erd-relationship-list';
import type { Entity } from '@/types';

/** The relationships of one table, in the table editor. Each opens its own editor. */
export function TableRelationships({ tableId, nodes, edges, onOpen }: { tableId: string; nodes: Node<Entity>[]; edges: Edge[]; onOpen: (edgeId: string) => void }) {
  const rows = useMemo(
    () => buildERDRelationshipRows(nodes, edges.filter(edge => edge.source === tableId || edge.target === tableId)),
    [nodes, edges, tableId],
  );
  if (rows.length === 0) return <p className="py-6 text-center text-[13px] text-muted-foreground">No relationships yet</p>;
  return (
    <div data-name-tips="left" className="rounded-tile border border-border bg-inset-surface">
      {rows.map(({ id, fromNodeId, fromTable, fromColumn, toNodeId, toTable }) => {
        const isChild = fromNodeId === tableId;
        const other = isChild ? toTable : fromTable;
        const role = fromNodeId === toNodeId ? 'Same table' : isChild ? 'Parent' : 'Child';
        return (
          <button key={id} type="button" aria-label={`${role === 'Same table' ? role : `${role}: ${other}`}, linked by ${fromColumn}`} title={`Linked by ${fromColumn}`} onClick={() => onOpen(id)}
            className="flex h-9.5 w-full items-center gap-2 border-t border-border px-3 text-left text-sm outline-none first:rounded-t-tile first:border-t-0 last:rounded-b-tile hover:bg-foreground/4 focus-visible:ring-3 focus-visible:ring-ring/45 focus-visible:ring-inset pointer-coarse:h-11">
            <Spline aria-hidden="true" className="size-3.75 shrink-0 text-muted-foreground" />
            <CutName name={other} tip={`${toTable} → ${fromTable}. Linked by ${fromColumn}`} className="flex-1 font-medium" />
            <span className="shrink-0 pl-2 text-[13px] text-muted-foreground">{role}</span>
          </button>
        );
      })}
    </div>
  );
}
