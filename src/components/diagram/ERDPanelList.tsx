import { useMemo, useRef } from 'react';
import type { Edge, Node } from '@xyflow/react';
import { ArrowRight, Pencil, Search, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CutName } from '@/components/ui/cut-name';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { ListTab } from '@/hooks/useERDPanels';
import { useScrollActiveRowIntoView } from '@/hooks/useScrollActiveRowIntoView';
import { buildERDRelationshipRows } from '@/lib/erd-relationship-list';
import { filterERDTables } from '@/lib/erd-table-list';
import type { Entity } from '@/types';

interface ERDPanelListProps {
  nodes: Node<Entity>[];
  edges: Edge[];
  tab: ListTab;
  onTabChange: (tab: ListTab) => void;
  search: string;
  onSearchChange: (search: string) => void;
  /** The table that the list points at on the canvas. */
  activeId: string | null;
  onShow: (tableId: string) => void;
  /** A row is pointed at or has the keyboard focus, or no longer. Only while Link tables waits for a table. */
  onPoint?: (tableId: string, isOver: boolean) => void;
  /** Opens the editor of a table; left out when the file cannot be changed. */
  onEdit?: (tableId: string) => void;
  onOpenRelationship: (edgeId: string) => void;
  onClose: () => void;
}

export const ROW = 'flex h-9.5 items-center rounded-lg text-sm pointer-coarse:h-11';
export const ROW_BUTTON = 'flex h-full min-w-0 flex-1 items-center gap-2 rounded-lg px-1 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/45 focus-visible:ring-inset';
/** In a narrow panel a longer name needs the place of the word "columns". */
const LONG_NAME = 20;

export const Count = ({ children }: { children: number }) => <span className="text-xs text-muted-foreground tabular-nums in-data-active:text-foreground">{children}</span>;
export const Empty = ({ children }: { children: string }) => <p className="px-4 py-10 text-center text-[13px] text-muted-foreground">{children}</p>;

/** The search field above the rows of a panel. */
export const ListSearch = ({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) => (
  <div className="relative mx-3 mb-2 shrink-0">
    <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
    <input
      type="search"
      data-list-search
      aria-label={label}
      placeholder={label}
      autoComplete="off"
      spellCheck={false}
      value={value}
      onChange={event => onChange(event.target.value)}
      className="h-8.5 w-full rounded-full bg-muted pr-3.5 pl-9 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/45 pointer-coarse:h-11 pointer-coarse:text-base"
    />
  </div>
);

/** What the panel shows while nothing is being edited: every table and every relationship of the file. */
export function ERDPanelList({ nodes, edges, tab, onTabChange, search, onSearchChange, activeId, onShow, onPoint, onEdit, onOpenRelationship, onClose }: ERDPanelListProps) {
  // Without the relationships whose table is gone, so the number in the tab is the number of rows.
  const relationships = useMemo(() => buildERDRelationshipRows(nodes, edges), [nodes, edges]);
  return (
    <>
      <div className="flex shrink-0 items-center gap-2 px-3 pt-3 pb-2">
        <Tabs value={tab} onValueChange={value => onTabChange(value as ListTab)} className="min-w-0 flex-1">
          <TabsList aria-label="Tables and relationships" className="w-full">
            <TabsTrigger value="tables">Tables <Count>{nodes.length}</Count></TabsTrigger>
            <TabsTrigger value="relationships">Relationships <Count>{relationships.length}</Count></TabsTrigger>
          </TabsList>
        </Tabs>
        <Button type="button" variant="ghost" size="icon" aria-label="Close panel" title="Close" onClick={onClose} className="size-7.5 shrink-0 rounded-full pointer-coarse:size-11"><X /></Button>
      </div>
      {tab === 'tables'
        ? <TableRows nodes={nodes} search={search} onSearchChange={onSearchChange} activeId={activeId} onShow={onShow} onPoint={onPoint} onEdit={onEdit} />
        : <RelationshipRows relationships={relationships} activeId={activeId} onOpen={onOpenRelationship} canEdit={Boolean(onEdit)} />}
    </>
  );
}

function TableRows({ nodes, search, onSearchChange, activeId, onShow, onPoint, onEdit }: Pick<ERDPanelListProps, 'nodes' | 'search' | 'onSearchChange' | 'activeId' | 'onShow' | 'onPoint' | 'onEdit'>) {
  const tables = useMemo(() => filterERDTables(nodes, search), [nodes, search]);
  const listRef = useRef<HTMLDivElement>(null);
  useScrollActiveRowIntoView(listRef);
  return (
    <>
      <ListSearch label="Search tables or columns" value={search} onChange={onSearchChange} />
      <div ref={listRef} data-name-tips="left" className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {tables.map(({ id, data: { name, color, columns } }) => {
          return (
            <div key={id} className={`${ROW} pr-1 hover:bg-foreground/4 has-[[aria-current]]:bg-muted`}>
              <button type="button" aria-label={`${name}, ${columns.length} ${columns.length === 1 ? 'column' : 'columns'}`} aria-current={id === activeId || undefined} onClick={() => onShow(id)} className={ROW_BUTTON}
                onPointerEnter={event => { if (event.pointerType !== 'touch') onPoint?.(id, true); }} onPointerLeave={event => { if (event.pointerType !== 'touch') onPoint?.(id, false); }}
                onFocus={event => { if (event.currentTarget.matches(':focus-visible')) onPoint?.(id, true); }} onBlur={() => onPoint?.(id, false)}>
                <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                <CutName name={name} className="flex-1 font-medium" />
                <span className="shrink-0 pr-1 pl-2 text-xs text-muted-foreground tabular-nums">
                  {columns.length}<span className={name.length > LONG_NAME ? 'hidden @min-[30rem]/panel:inline' : undefined}> {columns.length === 1 ? 'column' : 'columns'}</span>
                </span>
              </button>
              {onEdit && <Button type="button" variant="ghost" size="icon" aria-label={`Edit table ${name}`} title="Edit table" onClick={() => onEdit(id)} className="size-7.5 shrink-0 rounded-full text-muted-foreground pointer-coarse:size-11"><Pencil /></Button>}
            </div>
          );
        })}
        {tables.length === 0 && <Empty>{nodes.length > 0 ? 'No table or column has that name.' : onEdit ? 'No tables yet. Add one from the canvas.' : 'This file has no tables yet.'}</Empty>}
      </div>
    </>
  );
}

function RelationshipRows({ relationships, activeId, onOpen, canEdit }: { relationships: ReturnType<typeof buildERDRelationshipRows>; activeId: string | null; onOpen: (edgeId: string) => void; canEdit: boolean }) {
  const rows = useMemo(() => [...relationships]
    .sort((a, b) => a.toTable.localeCompare(b.toTable) || a.fromTable.localeCompare(b.fromTable) || a.fromColumn.localeCompare(b.fromColumn)), [relationships]);
  return (
    <div data-name-tips="left" className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pb-3">
      {rows.map(({ id, toTable: parent, fromTable: child, fromColumn: column, type }) => {
        const tip = `${parent} → ${child}. Linked by ${column}`;
        return (
          <button key={id} type="button" aria-label={`${parent} to ${child}, ${type}, linked by ${column}`} title={`Linked by ${column}`} aria-current={id === activeId || undefined} onClick={() => onOpen(id)}
            className={`${ROW} w-full gap-2 px-1 text-left font-medium outline-none hover:bg-foreground/4 focus-visible:ring-3 focus-visible:ring-ring/45 focus-visible:ring-inset aria-[current]:bg-muted`}>
            <CutName name={parent} tip={tip} className="shrink basis-auto" />
            <ArrowRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            <CutName name={child} tip={tip} className="shrink basis-auto" />
            <Badge variant="secondary" className="ml-auto">{type}</Badge>
          </button>
        );
      })}
      {rows.length === 0 && <Empty>{canEdit ? 'No relationships yet. Use Link tables on the canvas.' : 'No relationships yet.'}</Empty>}
    </div>
  );
}
