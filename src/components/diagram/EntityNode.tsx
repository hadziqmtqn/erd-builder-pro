import React, { memo, useState, useEffect, useMemo, useCallback, CSSProperties } from 'react';
import { Handle, Position, NodeProps, Node, useUpdateNodeInternals } from '@xyflow/react';
import { MoreHorizontal, Pencil, Trash2, Database, AlertTriangle, Copy, MessageSquare } from 'lucide-react';
import { Entity } from '../../types';
import { cn } from '../../lib/utils';
import { formatColumnType } from '../../lib/column-metadata';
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
import { useEditERDTable } from '@/contexts/ERDPanelContext';
import { CommentMarker, OPEN_COMMENT_EVENT, useERDComments } from './ERDComments';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
  AlertDialogBody,
} from "@/components/ui/alert-dialog";

type EntityNodeProps = NodeProps<Node<Entity>>;
export const NOTES_COMPANION_ENTITY_EDIT_EVENT = 'erdbpro:notes-companion-edit-entity';

interface ColumnRowProps {
  col: any;
  borderColor: string;
  hideHandles?: boolean;
  onDoubleClick?: (event: React.MouseEvent) => void;
}

// ERD-007.3: connection points show faintly on the whole table under the cursor (or selected) so they can be found,
// and fully on the hovered row; they are big enough to grab.
const handleBaseClass = '!w-3 !h-3 !border-2 !border-card cursor-crosshair opacity-0 transition-opacity duration-150 group-hover/table:!opacity-50 in-[.selected]:!opacity-50 group-hover:!opacity-100 group-focus-within:!opacity-100';

const DIFF_BORDER = { new: 'border-success', deleted: 'border-destructive', modified: 'border-warning' };

const HANDLE_HINT = 'Drag to a column of another table to link them';

const EntityColumnRow = memo(({ col, borderColor, hideHandles, onDoubleClick }: ColumnRowProps) => {
  const isFk = col._is_fk;
  const diffState = col.diffState as 'new' | 'deleted' | undefined;

  const leftStyle: CSSProperties = useMemo(() => ({
    top: '50%', left: '-4px', transform: 'translate(-50%, -50%)', backgroundColor: borderColor, zIndex: 50,
  }), [borderColor]);

  const rightStyle: CSSProperties = useMemo(() => ({
    top: '50%', right: '-4px', transform: 'translate(50%, -50%)', backgroundColor: borderColor, zIndex: 50,
  }), [borderColor]);

  const rowBgClass = useMemo(() => {
    if (diffState === 'new') return 'bg-success/10 hover:bg-success/15 border-b border-success/30';
    if (diffState === 'deleted') return 'bg-destructive/10 hover:bg-destructive/15 line-through opacity-50 border-b border-destructive/30';
    return 'border-border hover:bg-muted';
  }, [diffState]);

  return (
    <div
      className={cn("erd-column-row group relative px-3 py-2 flex items-center justify-between transition-colors border-b last:rounded-b-tile last:border-b-0", rowBgClass)}
      title={col.comment || undefined}
      onDoubleClick={onDoubleClick}
    >
      {hideHandles ? <>
        {col._is_ref && <>
          <Handle type="target" position={Position.Left} id={`col-${col.id}-target`} className={handleBaseClass} title={HANDLE_HINT} style={leftStyle} />
          <Handle type="target" position={Position.Right} id={`col-${col.id}-target-r`} className={handleBaseClass} title={HANDLE_HINT} style={rightStyle} />
        </>}
        {col._is_fk && <>
          <Handle type="source" position={Position.Left} id={`col-${col.id}-source-l`} className={handleBaseClass} title={HANDLE_HINT} style={leftStyle} />
          <Handle type="source" position={Position.Right} id={`col-${col.id}-source`} className={handleBaseClass} title={HANDLE_HINT} style={rightStyle} />
        </>}
      </> : <>
        <Handle type="target" position={Position.Left} id={`col-${col.id}-target`} className={handleBaseClass} title={HANDLE_HINT} style={leftStyle} />
        <Handle type="source" position={Position.Left} id={`col-${col.id}-source-l`} className={handleBaseClass} title={HANDLE_HINT} style={leftStyle} />
        <Handle type="source" position={Position.Right} id={`col-${col.id}-source`} className={handleBaseClass} title={HANDLE_HINT} style={rightStyle} />
        <Handle type="target" position={Position.Right} id={`col-${col.id}-target-r`} className={handleBaseClass} title={HANDLE_HINT} style={rightStyle} />
      </>}

      <div className="flex items-center gap-2">
        <span className={cn(
          "text-sm font-medium", 
          col.is_pk ? "text-foreground" : "text-foreground/80",
          diffState === 'new' && "text-success font-semibold",
          diffState === 'deleted' && "text-destructive line-through"
        )}>
          {diffState === 'new' ? `+ ${col.name}` : diffState === 'deleted' ? `- ${col.name}` : col.name}
        </span>
      </div>

      <div className="flex flex-col items-end gap-0.5 max-w-35">
        <div className="flex items-center gap-1.5">
          <span className={cn("text-xs font-mono", diffState === 'new' ? "text-success" : diffState === 'deleted' ? "text-destructive" : "text-muted-foreground")}>
            {formatColumnType(col.type, col.max_length, col.numeric_precision, col.numeric_scale).toLowerCase()}
          </span>
          {col.comment && <MessageSquare className="w-3 h-3 text-muted-foreground" />}
          {(col.is_pk || isFk) && (
            <div className="flex items-center gap-1">
              {col.is_pk && <span className="text-xs font-bold text-muted-foreground uppercase">pk</span>}
              {isFk && <span className="text-xs font-bold text-muted-foreground uppercase">fk</span>}
            </div>
          )}
        </div>
        {col.type.toUpperCase() === 'ENUM' && col.enum_values && (
          <span className="font-mono italic text-right leading-tight wrap-break-word max-w-full text-xs text-muted-foreground">
            ({col.enum_values})
          </span>
        )}
      </div>
    </div>
  );
});

const EntityNode = ({ data, id, selected }: EntityNodeProps) => {
  const comments = useERDComments();
  const { isReadOnly: isViewOnly, duplicateEntity, sourceType, setSelectedNodeId } = useEntityNodeContext();
  const editTable = useEditERDTable();
  const isNotesCompanion = Boolean((data as any)._notesCompanion);
  const isProductionDb = !isNotesCompanion && (sourceType === 'production_db' || !!(data as any).isReadOnly);
  const isReadOnly = isViewOnly || !!data.isDiffMode || isProductionDb;

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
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
    if (isReadOnly) return;
    if (isNotesCompanion) {
      window.dispatchEvent(new CustomEvent(NOTES_COMPANION_ENTITY_EDIT_EVENT, { detail: { id } }));
      return;
    }
    setSelectedNodeId(id);
    editTable?.(id);
  }, [isReadOnly, isNotesCompanion, id, setSelectedNodeId, editTable]);

  // ERD-007.3: a single click on a table opens its editor (owner's call A, 11 December 2026). The Notes companion
  // pane keeps double-click, so its hint stays.
  const editHint = isReadOnly ? undefined : isNotesCompanion ? "Double-click to edit table" : "Click to edit table";

  const handleDeleteClick = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isReadOnly) return;
    setShowDeleteConfirm(true);
  }, [isReadOnly]);

  const handleDuplicate = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isReadOnly) return;
    duplicateEntity(id);
  }, [isReadOnly, duplicateEntity, id]);

  const handleComment = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent(OPEN_COMMENT_EVENT, { detail: { type: 'table', id } }));
  };

  const confirmDelete = () => {
    window.dispatchEvent(new CustomEvent('deleteEntity', { detail: id }));
    setShowDeleteConfirm(false);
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

  const containerClasses = useMemo(() => cn(
    "group/table bg-card text-foreground rounded-tile border min-w-[220px] erd-node-container",
    diffState ? DIFF_BORDER[diffState] : "border-node-line",
    selected && "border-info ring-1 ring-info",
    diffState === 'deleted' && "opacity-40"
  ), [selected, diffState]);

  const sortedColumns = useMemo(() => 
    [...data.columns].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)),
    [data.columns]
  );

  // View-only members keep the menu for its Comment item; the edit items below stay behind !isReadOnly.
  const contextMenuEnabled = (!isViewOnly || Boolean(comments)) && !isNotesCompanion && !isProductionDb && !data.isDiffMode;

  const table = (
    <div className="relative">
      {!data.isDiffMode && <div className="absolute -right-1 -top-1 z-20"><CommentMarker anchor={{ type: 'table', id }} /></div>}
      <div
        className={containerClasses}
        style={{ overflow: 'visible' }}
      >
        <div 
          className="px-3 py-2 flex items-center justify-between rounded-t-tile border-b border-node-line cursor-pointer group/header"
          style={{ backgroundColor: headerBg }}
          onDoubleClick={isReadOnly ? undefined : handleEdit}
          title={editHint}
        >
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 transition-transform group-hover/header:rotate-12" style={{ color: borderColor }} />
            <span className={cn(
              "font-bold text-sm",
              diffState === 'deleted' && "line-through text-destructive"
            )}>
              {data.name}
            </span>
            {diffState === 'new' && (
              <span className="px-1 py-0.5 text-xs font-bold bg-success/10 text-success border border-success/30 rounded-sm uppercase">NEW</span>
            )}
            {diffState === 'deleted' && (
              <span className="px-1 py-0.5 text-xs font-bold bg-destructive/10 text-destructive border border-destructive/30 rounded-sm uppercase">DEL</span>
            )}
            {diffState === 'modified' && (
              <span className="px-1 py-0.5 text-xs font-bold bg-warning/10 text-warning border border-warning/30 rounded-sm uppercase">MOD</span>
            )}
          </div>
          
          {!isNotesCompanion && (!isReadOnly || (isViewOnly && Boolean(comments) && !data.isDiffMode && !isProductionDb)) && (
            <DropdownMenu>
              <DropdownMenuTrigger aria-label={`Actions for table ${data.name}`} 
                className="nodrag nopan p-1 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition-colors focus:outline-none"
                onPointerDown={(e) => e.stopPropagation()}
                onPointerUp={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                <MoreHorizontal className="w-4 h-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent 
                align="end" 
                className="w-44 bg-popover border-border text-popover-foreground z-1000" 
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
              >
                {!isReadOnly && (
                  <>
                    <DropdownMenuItem onClick={handleEdit} className="cursor-pointer hover:bg-muted focus:bg-muted">
                      <Pencil className="w-4 h-4 mr-2" />
                      Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={handleDuplicate} className="cursor-pointer hover:bg-muted focus:bg-muted">
                      <Copy className="w-4 h-4 mr-2" />
                      Duplicate
                    </DropdownMenuItem>
                  </>
                )}
                {comments && (
                  <DropdownMenuItem onClick={handleComment} className="cursor-pointer hover:bg-muted focus:bg-muted">
                    <MessageSquare className="w-4 h-4 mr-2" />
                    Comment
                  </DropdownMenuItem>
                )}
                {!isReadOnly && (
                  <>
                    <DropdownMenuSeparator className="bg-border" />
                    <DropdownMenuItem onClick={handleDeleteClick} className="cursor-pointer text-destructive focus:text-destructive hover:bg-destructive/10 focus:bg-destructive/10">
                      <Trash2 className="w-4 h-4 mr-2" />
                      Delete Table
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        {/* Columns */}
        <div
          className={cn("flex flex-col", !isReadOnly && "cursor-pointer")}
          onDoubleClick={isReadOnly ? undefined : handleEdit}
          title={editHint}
        >
          {sortedColumns.map((col: any) => (
            <EntityColumnRow
              key={col.id}
              col={col}
              borderColor={borderColor}
              hideHandles={isProductionDb}
              onDoubleClick={isReadOnly ? undefined : handleEdit}
            />
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <>
      {contextMenuEnabled ? (
        <ContextMenu>
          <ContextMenuTrigger className="contents">
            {table}
          </ContextMenuTrigger>
          <ContextMenuContent className="w-48">
            {!isReadOnly && (
              <>
                <ContextMenuItem onClick={handleEdit}>
                  <Pencil aria-hidden="true" />
                  Edit
                </ContextMenuItem>
                <ContextMenuItem onClick={handleDuplicate}>
                  <Copy aria-hidden="true" />
                  Duplicate
                </ContextMenuItem>
              </>
            )}
            {comments && <ContextMenuItem onClick={handleComment}>
              <MessageSquare aria-hidden="true" />
              Comment
            </ContextMenuItem>}
            {!isReadOnly && (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem variant="destructive" onClick={handleDeleteClick}>
                  <Trash2 aria-hidden="true" />
                  Delete
                </ContextMenuItem>
              </>
            )}
          </ContextMenuContent>
        </ContextMenu>
      ) : table}

      <AlertDialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <AlertDialogContent size="sm" className="max-w-100">
          <AlertDialogHeader>
            <AlertDialogMedia className="bg-destructive/10">
              <AlertTriangle className="w-5 h-5 text-destructive" />
            </AlertDialogMedia>
            <AlertDialogTitle>Delete Table</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogBody>
            <AlertDialogDescription>
              Are you sure you want to delete the table <strong>{data.name}</strong>? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={(e) => { e.stopPropagation(); setShowDeleteConfirm(false); }}>Cancel</AlertDialogCancel>
            <AlertDialogAction 
              onClick={(e) => {
                e.stopPropagation();
                confirmDelete();
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

    </>
  );
};

export default memo(EntityNode);
