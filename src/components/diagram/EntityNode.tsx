import React, { memo, useEffect, useMemo, useCallback, type ReactNode } from 'react';
import { Handle, Position, NodeProps, Node, useUpdateNodeInternals } from '@xyflow/react';
import { Copy, Ellipsis, MessageCircle, Pencil, StickyNote, Table2, Trash2 } from 'lucide-react';
import { Entity } from '../../types';
import { Badge } from '@/components/ui/badge';
import { cn } from '../../lib/utils';
import { typeLabel } from '../../lib/column-type-names';
import { CutName } from '@/components/ui/cut-name';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { useEntityNodeContext } from '@/contexts/EntityNodeContext';
import { useActiveColumns, useERDTableActions } from '@/contexts/ERDPanelContext';
import { columnIcon } from './column-icon';
import { CommentMarker, OPEN_COMMENT_EVENT, useERDComments } from './ERDComments';

type EntityNodeProps = NodeProps<Node<Entity>>;
export const NOTES_COMPANION_ENTITY_EDIT_EVENT = 'erdbpro:notes-companion-edit-entity';

interface ColumnRowProps {
  col: any;
  /** The panel is about this column. */
  isActive: boolean;
  hideHandles?: boolean;
  /** A relationship can be drawn from and to this table. */
  isConnectable?: boolean;
  onDoubleClick?: (event: React.MouseEvent) => void;
}

/**
 * Connection points show only in the row that is pointed at, in a file that can be changed (`connectable`) and never on a
 * touch screen, where a finger cannot hit them. Their middle lies on the edge of the table. They are hidden by their
 * opacity alone, because React Flow measures where they are.
 */
const HANDLE_CLASS = cn(
  'size-3! cursor-crosshair border-2! border-card! bg-info! opacity-0 transition-opacity duration-150 after:absolute after:top-1/2 after:left-1/2 after:size-6 after:-translate-1/2',
  'group-hover/row:[&.connectable]:opacity-100 [&.connectingfrom]:opacity-100 [&.connectingto]:opacity-100 pointer-coarse:pointer-events-none! pointer-coarse:opacity-0!',
);
const LEFT = { top: '50%', left: 0, transform: 'translate(-50%, -50%)', zIndex: 50 };
const RIGHT = { top: '50%', right: 0, transform: 'translate(50%, -50%)', zIndex: 50 };

const DIFF_BORDER = { new: 'border-success', deleted: 'border-destructive', modified: 'border-warning' };
const DIFF_ROW = {
  new: 'bg-success/10 text-success hover:bg-success/15',
  deleted: 'bg-destructive/10 text-destructive line-through opacity-50 hover:bg-destructive/15',
};

const point = (type: 'source' | 'target', isLeft: boolean, id: string, isConnectable?: boolean) => (
  <Handle type={type} isConnectable={isConnectable} position={isLeft ? Position.Left : Position.Right} id={id} className={HANDLE_CLASS} title="Drag to a column in another table" style={isLeft ? LEFT : RIGHT} />
);

const EntityColumnRow = memo(({ col, isActive, hideHandles, isConnectable, onDoubleClick }: ColumnRowProps) => {
  const diffState = col.diffState as 'new' | 'deleted' | undefined;
  const KeyIcon = col.is_pk || col._is_fk ? columnIcon(col) : null;
  const name = diffState === 'new' ? `+ ${col.name}` : diffState === 'deleted' ? `- ${col.name}` : col.name;
  return (
    <div
      className={cn(
        'erd-column-row group/row relative flex h-7.5 items-center gap-1.75 px-3.5 text-[13px] last:rounded-b-tile has-[.connectingto]:bg-info/15',
        diffState ? DIFF_ROW[diffState] : isActive ? 'bg-info/15' : 'hover:bg-muted',
      )}
      title={col.comment || undefined}
      onDoubleClick={onDoubleClick}
    >
      {(!hideHandles || col._is_ref) && <>{point('target', true, `col-${col.id}-target`, isConnectable)}{point('target', false, `col-${col.id}-target-r`, isConnectable)}</>}
      {(!hideHandles || col._is_fk) && <>{point('source', true, `col-${col.id}-source-l`, isConnectable)}{point('source', false, `col-${col.id}-source`, isConnectable)}</>}
      {KeyIcon && <KeyIcon aria-label={col.is_pk ? 'Primary key' : 'Foreign key'} className="size-3.5 shrink-0 text-muted-foreground" />}
      <CutName name={name} className="flex-initial" />
      {col.comment && <StickyNote aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />}
      <span className={cn('ml-auto shrink-0 pl-3 font-mono text-[11.5px]', !diffState && 'text-muted-foreground')}>{typeLabel(col)}</span>
    </div>
  );
});

const DIFF_BADGE = {
  new: { label: 'New', variant: 'success' },
  deleted: { label: 'Removed', variant: 'destructive' },
  modified: { label: 'Changed', variant: 'warning' },
} as const;
const stop = (event: React.SyntheticEvent) => event.stopPropagation();

const EntityNode = ({ data, id, selected, isConnectable }: EntityNodeProps) => {
  const comments = useERDComments();
  const activeColumns = useActiveColumns(id, data.columns);
  const { isReadOnly: isViewOnly, sourceType, setSelectedNodeId } = useEntityNodeContext();
  const actions = useERDTableActions();
  const isNotesCompanion = Boolean((data as any)._notesCompanion);
  const isProductionDb = !isNotesCompanion && (sourceType === 'production_db' || !!(data as any).isReadOnly);
  const isReadOnly = isViewOnly || !!data.isDiffMode || isProductionDb;

  const updateNodeInternals = useUpdateNodeInternals();

  const columnOrderHash = useMemo(() => 
    data.columns.map(c => `${c.id}-${c.name}-${c.sort_order}`).join(','),
    [data.columns]
  );

  useEffect(() => {
    updateNodeInternals(id);
  }, [id, columnOrderHash, updateNodeInternals]);

  // Stable handlers: EntityColumnRow is memoized, so a new function per render would re-render every row.
  const handleEdit = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isReadOnly || actions?.isLinking) return;
    if (isNotesCompanion) {
      window.dispatchEvent(new CustomEvent(NOTES_COMPANION_ENTITY_EDIT_EVENT, { detail: { id } }));
      return;
    }
    if (actions) actions.edit(id);
    else setSelectedNodeId(id);
  }, [isReadOnly, isNotesCompanion, id, setSelectedNodeId, actions]);

  // ERD-007.3: a single click on a table opens its editor (owner's call A, 11 December 2026). The Notes companion
  // pane keeps double-click, so its hint stays.
  const editHint = isReadOnly || actions?.isLinking ? undefined : isNotesCompanion ? "Double-click to edit table" : "Click to edit table";

  const handleDeleteClick = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isReadOnly) return;
    window.dispatchEvent(new CustomEvent('deleteEntity', { detail: id }));
  }, [isReadOnly, id]);

  const handleDuplicate = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isReadOnly) return;
    actions?.duplicate(id);
  }, [isReadOnly, actions, id]);

  const handleComment = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent(OPEN_COMMENT_EVENT, { detail: { type: 'table', id } }));
  };

  const diffState = data.diffState as 'new' | 'deleted' | 'modified' | undefined;

  const { borderColor, headerBg } = useMemo(() => {
    if (diffState === 'new') {
      return {
        borderColor: 'var(--success)',
        headerBg: 'color-mix(in oklab, var(--success) 15%, transparent)',
      };
    }
    if (diffState === 'deleted') {
      return {
        borderColor: 'var(--destructive)',
        headerBg: 'color-mix(in oklab, var(--destructive) 15%, transparent)',
      };
    }
    if (diffState === 'modified') {
      return {
        borderColor: 'var(--warning)',
        headerBg: 'color-mix(in oklab, var(--warning) 15%, transparent)',
      };
    }
    return {
      borderColor: data.color,
      headerBg: `${data.color}20`,
    };
  }, [data.color, diffState]);

  const containerClasses = cn(
    'group/table erd-node-container w-max min-w-55 max-w-80 rounded-tile border bg-card text-foreground',
    diffState ? DIFF_BORDER[diffState] : 'border-node-line',
    selected && 'border-info ring-1 ring-info',
    diffState === 'deleted' && 'opacity-40',
  );

  const sortedColumns = useMemo(() => 
    [...data.columns].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)),
    [data.columns]
  );

  // View-only members keep the menu for its Comment item; the other items stay behind !isReadOnly.
  const hasMenu = (!isReadOnly || (isViewOnly && Boolean(comments))) && !isNotesCompanion && !isProductionDb && !data.isDiffMode;
  const menu = (Item: typeof DropdownMenuItem | typeof ContextMenuItem, line: ReactNode) => <>
    {!isReadOnly && <Item onClick={handleEdit}><Pencil aria-hidden="true" />Edit</Item>}
    {!isReadOnly && <Item onClick={handleDuplicate}><Copy aria-hidden="true" />Duplicate</Item>}
    {comments && <Item onClick={handleComment}><MessageCircle aria-hidden="true" />Comment</Item>}
    {!isReadOnly && <>{line}<Item variant="destructive" onClick={handleDeleteClick}><Trash2 aria-hidden="true" />Delete</Item></>}
  </>;

  const table = (
    <div className="relative">
      {!data.isDiffMode && <div className="absolute -top-4 -right-2.5 z-20"><CommentMarker anchor={{ type: 'table', id }} /></div>}
      <div className={containerClasses}>
        <div
          className={cn('flex h-9.5 items-center gap-2 rounded-t-tile border-b border-border pt-0.5 pl-3.5', hasMenu ? 'pr-1.75' : 'pr-3.5', !isReadOnly && 'cursor-pointer')}
          style={{ backgroundColor: headerBg }}
          onDoubleClick={isReadOnly ? undefined : handleEdit}
          title={editHint}
        >
          <Table2 aria-hidden="true" className="size-4 shrink-0" style={{ color: borderColor }} />
          <CutName name={data.name} className={cn('flex-1 text-sm font-semibold tracking-tight', diffState === 'deleted' && 'text-destructive line-through')} />
          {diffState && <Badge variant={DIFF_BADGE[diffState].variant} className="mr-1.5">{DIFF_BADGE[diffState].label}</Badge>}
          {hasMenu && (
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={`Table actions: ${data.name}`}
                tabIndex={-1}
                className="nodrag nopan grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground opacity-0 outline-none group-hover/table:opacity-100 hover:bg-foreground/8 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring data-popup-open:opacity-100 in-data-linking:hidden pointer-coarse:hidden"
                onPointerDown={stop} onPointerUp={stop} onClick={stop} onDoubleClick={stop}
              >
                <Ellipsis className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44" onPointerDown={stop} onClick={stop}>
                {menu(DropdownMenuItem, <DropdownMenuSeparator />)}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <div className={cn('flex flex-col', !isReadOnly && 'cursor-pointer')} onDoubleClick={isReadOnly ? undefined : handleEdit} title={editHint}>
          {sortedColumns.map((col: any) => (
            <EntityColumnRow key={col.id} col={col} isActive={col._isPreview || activeColumns.includes(col.id)} hideHandles={isProductionDb} isConnectable={isConnectable} onDoubleClick={isReadOnly ? undefined : handleEdit} />
          ))}
        </div>
      </div>
    </div>
  );

  if (!hasMenu) return table;
  return (
    <ContextMenu>
      <ContextMenuTrigger className="contents">{table}</ContextMenuTrigger>
      <ContextMenuContent className="w-48">{menu(ContextMenuItem, <ContextMenuSeparator />)}</ContextMenuContent>
    </ContextMenu>
  );
};

export default memo(EntityNode);
