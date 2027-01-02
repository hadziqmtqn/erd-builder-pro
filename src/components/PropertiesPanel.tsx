import { toast } from 'sonner';
import { COLUMN_HINTS } from '@/lib/erd-plain-labels';
import { useState, useEffect, useRef, type PointerEvent, type ReactNode } from 'react';
import { ArrowLeft, Plus, Trash2, Key, Check, X, Type, GripVertical, Wand2, MoreHorizontal, Clock3 } from 'lucide-react';
import { Entity, Column } from '../types';
import { cn } from '../lib/utils';
import ConfirmModal from './ConfirmModal';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ColumnTypeSelect } from './ColumnTypeSelect';
import TableCodePanel from './diagram/TableCodePanel';
import { newColumnName } from '@/lib/column-names';
import { normalizeColumnDefault, supportsColumnLength, supportsNumericPrecision } from '@/lib/column-metadata';
import { reorderColumns } from '@/lib/reorder-columns';
import { fitTableDetails } from '@/lib/table-details';
import { useEditingEntity } from '@/hooks/useEditingEntity';
import type { WaitingEditRef } from '@/hooks/useWaitingTableEdit';

const THEME_COLORS = ['#6366f1', '#8b5cf6', '#ec4899', '#3b82f6', '#10b981', '#f59e0b', '#ef4444'];
const DEFAULT_VARCHAR_LENGTH = 255;
const AUDIT_COLUMN_OPTIONS = [
  { name: 'created_at', type: 'TIMESTAMP', is_nullable: false },
  { name: 'updated_at', type: 'TIMESTAMP', is_nullable: false },
  { name: 'deleted_at', type: 'TIMESTAMP', is_nullable: true },
] as const;

const optionalInt = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};

interface PropertiesPanelProps {
  selectedEntity: Entity | null;
  onUpdateEntity: (entity: Entity, options?: { immediate?: boolean }) => void;
  /** Holds the edit that waits here, for an app that must send it before it leaves the file. */
  waitingEditRef?: WaitingEditRef;
  onDeleteEntity: (id: string) => void;
  onBackToTables?: () => void;
  propertiesOnly?: boolean;
  /** Extra header buttons after Delete, e.g. pin and close of the table popover. */
  headerActions?: ReactNode;
  dbmlReadOnly?: boolean;
}

export default function PropertiesPanel({ 
  selectedEntity, 
  onUpdateEntity, 
  waitingEditRef,
  onDeleteEntity,
  onBackToTables,
  propertiesOnly = false,
  headerActions,
  dbmlReadOnly = false,
}: PropertiesPanelProps) {
  const { editingEntity, setEditingEntity, typeText, syncWithParent, cancelPendingSync, sendWaitingEdit } = useEditingEntity(selectedEntity, onUpdateEntity, waitingEditRef);
  const [activeEditorTab, setActiveEditorTab] = useState<'properties' | 'schema' | 'dbml'>('properties');
  const [openAttributeColumnId, setOpenAttributeColumnId] = useState<string | null>(null);
  const [auditColumnSelection, setAuditColumnSelection] = useState<Record<string, boolean>>(
    Object.fromEntries(AUDIT_COLUMN_OPTIONS.map(column => [column.name, true])),
  );
  const [auditColumnMenuOpen, setAuditColumnMenuOpen] = useState(false);
  const [draggedColumnId, setDraggedColumnId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; position: 'before' | 'after' } | null>(null);
  const draggedColumnIdRef = useRef<string | null>(null);
  const dropTargetRef = useRef<typeof dropTarget>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollToEndRef = useRef(false);
  const lastAddedIdRef = useRef<string | null>(null);

  // Auto-scroll to bottom when columns are added here, not when Undo or a reload brings one back
  useEffect(() => {
    if (!scrollToEndRef.current) return;
    scrollToEndRef.current = false;
    requestAnimationFrame(() => {
      scrollRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    });
  }, [editingEntity?.columns]);
  
  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    onConfirm: () => void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {}
  });

  if (!selectedEntity || !editingEntity) return null;

  const handleEntityNameChange = (name: string) => {
    typeText({ ...editingEntity, name });
  };

  const handleColorChange = (color: string) => {
    const updated = { ...editingEntity, color };
    syncWithParent(updated, true); // Immediate update for color
  };

  const addColumn = () => {
    const maxSortOrder = editingEntity.columns.reduce((max, col) => Math.max(max, col.sort_order || 0), -1);
    const newColumn: Column = {
      id: Math.random().toString(36).substring(2, 11),
      name: newColumnName(editingEntity.columns),
      type: 'VARCHAR',
      max_length: DEFAULT_VARCHAR_LENGTH,
      is_pk: false,
      is_nullable: true,
      default_value: 'NULL',
      sort_order: maxSortOrder + 1,
    };
    const updated = {
      ...editingEntity,
      columns: [...editingEntity.columns, newColumn],
    };
    // Track the new column ID for auto-focus
    lastAddedIdRef.current = newColumn.id;
    scrollToEndRef.current = true;
    syncWithParent(updated, true); // Immediate save for new column
  };

  const generateAuditColumns = () => {
    const existingNames = new Set(editingEntity.columns.map(column => column.name.toLowerCase()));
    const columnsToAdd = AUDIT_COLUMN_OPTIONS.filter(column => auditColumnSelection[column.name] && !existingNames.has(column.name));
    if (columnsToAdd.length === 0) {
      toast.info('Selected audit columns already exist or none were selected');
      return;
    }

    const nextSortOrder = editingEntity.columns.reduce((max, column) => Math.max(max, column.sort_order || 0), -1) + 1;
    const generatedColumns: Column[] = columnsToAdd.map((column, index) => ({
      id: crypto.randomUUID(),
      name: column.name,
      type: column.type,
      is_pk: false,
      is_nullable: column.is_nullable,
      default_value: normalizeColumnDefault(column.is_nullable ? 'NULL' : null, column.is_nullable),
      sort_order: nextSortOrder + index,
    }));
    const updated = { ...editingEntity, columns: [...editingEntity.columns, ...generatedColumns] };
    lastAddedIdRef.current = generatedColumns[generatedColumns.length - 1].id;
    scrollToEndRef.current = true;
    syncWithParent(updated, true);
    setAuditColumnMenuOpen(false);
    toast.success(`${generatedColumns.length} audit column${generatedColumns.length === 1 ? '' : 's'} added`);
  };

  const normalizeColumns = () => {
    // Sort PKs first, then everything else by their current sort order
    const PKs = editingEntity.columns.filter(c => c.is_pk).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
    const nonPKs = editingEntity.columns.filter(c => !c.is_pk).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
    
    const combined = [...PKs, ...nonPKs].map((col, index) => ({
      ...col,
      sort_order: index
    }));

    const updated = { ...editingEntity, columns: combined };
    syncWithParent(updated, true); // CRITICAL: Immediate save for normalization
  };

  /** The table with an edit of one column, as it is sent. */
  const withColumn = (colId: string, updates: Partial<Column>): Entity => ({
    ...editingEntity,
    columns: editingEntity.columns.map(c => {
      if (c.id !== colId) return c;
      const next = { ...c, ...updates };
      const defaultValue = normalizeColumnDefault(next.default_value, Boolean(next.is_nullable));
      return Boolean(next.is_nullable) && !defaultValue
        ? { ...next, default_value: 'NULL' }
        : { ...next, default_value: defaultValue };
    }),
  });

  /** Shows text that is still being typed; `left` is what leaving the field sends, the same as its `onBlur`. */
  const updateColumnLocal = (colId: string, updates: Partial<Column>, left?: Entity) => {
    typeText({
      ...editingEntity,
      columns: editingEntity.columns.map(c => c.id === colId ? { ...c, ...updates } : c),
    }, left);
  };

  const updateColumnSync = (colId: string, updates: Partial<Column>, immediate: boolean = false) => {
    if ('type' in updates) {
      const currentCol = editingEntity.columns.find(c => c.id === colId);
      updates = {
        ...updates,
        ...(/^varchar$/i.test(String(updates.type)) && currentCol?.max_length == null && { max_length: DEFAULT_VARCHAR_LENGTH }),
        ...(!supportsColumnLength(updates.type) && { max_length: null }),
        ...(!supportsNumericPrecision(updates.type) && { numeric_precision: null, numeric_scale: null }),
      };
    }
    syncWithParent(withColumn(colId, updates), immediate);
  };

  const handleReorder = (reorderedColumns: Column[]) => {
    const updated = { ...editingEntity, columns: reorderedColumns };
    syncWithParent(updated, true); // Immediate sync on drop
  };

  const clearColumnDrag = () => {
    draggedColumnIdRef.current = null;
    dropTargetRef.current = null;
    setDropTarget(null);
    setDraggedColumnId(null);
  };

  const handleColumnPointerDown = (event: PointerEvent<HTMLButtonElement>, columnId: string) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    draggedColumnIdRef.current = columnId;
    setDraggedColumnId(columnId);
  };

  const handleColumnPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (!draggedColumnIdRef.current) return;
    event.preventDefault();
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-column-id]');
    const id = target?.dataset.columnId;
    if (!target || !id) return;
    const rect = target.getBoundingClientRect();
    const position = event.clientY < rect.top + rect.height / 2
      ? 'before'
      : 'after';
    const next = { id, position } as const;
    dropTargetRef.current = next;
    setDropTarget(current => current?.id === id && current.position === position ? current : next);
  };

  const handleColumnPointerUp = (event: PointerEvent<HTMLButtonElement>, sourceId: string) => {
    event.preventDefault();
    const target = dropTargetRef.current;
    const reordered = target && reorderColumns(editingEntity.columns, sourceId, target.id, target.position);
    if (reordered) handleReorder(reordered);
    clearColumnDrag();
  };

  const deleteColumn = (colId: string) => {
    const columns = editingEntity.columns.filter(c => c.id !== colId);
    const updated = { ...editingEntity, ...fitTableDetails(editingEntity, columns), columns };
    syncWithParent(updated, true); // Immediate save for deletion
  };

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="shrink-0 border-b border-border bg-pane px-4 py-3">
        <div className="mb-3 flex min-w-0 items-center gap-2 text-xs">
          {onBackToTables ? <>
            <button type="button" onClick={onBackToTables} className="flex shrink-0 items-center gap-1 font-medium text-muted-foreground hover:text-foreground">
              <ArrowLeft className="size-3.5" /> Tables
            </button>
            <span className="text-muted-foreground">/</span>
            <span className="truncate font-medium text-foreground">{editingEntity.name}</span>
          </> : <span className="truncate font-medium text-foreground">{editingEntity.name}</span>}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="ml-auto shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
            title="Delete table"
            aria-label={`Delete table ${editingEntity.name}`}
            onClick={() => setConfirmModal({
              isOpen: true,
              title: 'Delete Table',
              message: `Are you sure you want to delete the table "${editingEntity.name}"? This action cannot be undone.`,
              onConfirm: () => {
                cancelPendingSync();
                onDeleteEntity(editingEntity.id);
                setConfirmModal(prev => ({ ...prev, isOpen: false }));
              },
            })}
          >
            <Trash2 className="size-4" />
          </Button>
          {headerActions}
        </div>
        {!propertiesOnly && <div className="flex w-full gap-1 rounded-lg border border-border bg-muted p-1" aria-label="Table editor sections">
          {[
            ['properties', 'Properties'],
            ['schema', 'Schema'],
            ['dbml', 'As text'],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={activeEditorTab === value}
              title={value === 'dbml' ? 'This table written as DBML text' : undefined}
              onClick={() => setActiveEditorTab(value as 'properties' | 'schema' | 'dbml')}
              className={cn(
                'flex flex-1 items-center justify-center rounded-md px-3 py-2 text-xs font-semibold transition-colors',
                activeEditorTab === value
                  ? 'bg-card text-foreground shadow-segment'
                  : 'text-muted-foreground hover:bg-background/60 hover:text-foreground',
              )}
            >
              {label}
            </button>
          ))}
        </div>}
      </div>

      {!propertiesOnly && activeEditorTab !== 'properties' ? (
        <TableCodePanel
          entity={editingEntity}
          mode={activeEditorTab}
          dbmlReadOnly={dbmlReadOnly}
          onUpdateEntity={(updated) => {
            setEditingEntity(updated);
            onUpdateEntity(updated);
          }}
        />
      ) : (
      <>
      <div className="shrink-0 bg-pane pt-6 px-6 pb-4 border-b border-border shadow-pane z-10">
        {/* Entity Settings */}
        <section className="space-y-4">
          <div className="space-y-2">
            <Label className="text-xs font-bold uppercase text-muted-foreground">Table Name</Label>
            <div className="relative">
              <Type className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground z-10" />
              <Input
                aria-label="Table name"
                type="text"
                value={editingEntity.name}
                onChange={(e) => handleEntityNameChange(e.target.value)}
                onBlur={() => syncWithParent(editingEntity)}
                data-table-name-input={editingEntity.id}
                className="pl-10 h-8.5 transition-colors focus:ring-1"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-xs font-bold uppercase text-muted-foreground">Theme Color</Label>
            <div className="flex flex-wrap gap-2 pt-1">
              {THEME_COLORS.map(color => (
                <button
                  aria-label={`Use table color ${color}`}
                  key={color}
                  onClick={() => handleColorChange(color)}
                  className={cn(
                    "w-7 h-7 rounded-full border-2 transition-colors ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                    editingEntity.color === color ? "border-foreground scale-110 shadow-card" : "border-transparent hover:scale-105"
                  )}
                  style={{ backgroundColor: color }}
                />
              ))}
              <label
                className={cn(
                  "relative w-7 h-7 rounded-full border-2 transition-colors cursor-pointer ring-offset-background focus-within:outline-none focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2",
                  !THEME_COLORS.includes(editingEntity.color) ? "border-foreground scale-110 shadow-card" : "hover:scale-105"
                )}
                style={{
                  borderColor: !THEME_COLORS.includes(editingEntity.color) ? undefined : editingEntity.color,
                  backgroundColor: !THEME_COLORS.includes(editingEntity.color) ? editingEntity.color : 'transparent',
                }}
                title="Custom color"
              >
                <Input
                  aria-label="Custom table color"
                  type="color"
                  value={editingEntity.color}
                  onChange={(e) => handleColorChange(e.target.value)}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                />
              </label>
            </div>
          </div>
        </section>
      </div>

      {/* Columns Settings Header */}
      <div className="shrink-0 flex items-center justify-between bg-popover/95 py-2 px-6 border-b border-border z-10 shadow-pane">
          <div className="flex items-center gap-2">
            <Label className="text-xs font-bold uppercase text-muted-foreground">Columns ({editingEntity.columns.length})</Label>
            <Button
              aria-label="Normalize (PKs to top)"
              variant="ghost"
              size="icon"
              onClick={normalizeColumns}
              className="size-7 text-muted-foreground hover:text-primary transition-colors"
              title="Normalize (PKs to top)"
            >
              <Wand2 className="w-3.5 h-3.5" />
            </Button>
            <Popover open={auditColumnMenuOpen} onOpenChange={setAuditColumnMenuOpen}>
              <PopoverTrigger
                render={
                  <Button variant="ghost" size="icon" className="size-7 text-muted-foreground hover:text-primary" title="Generate audit columns" aria-label="Generate audit columns">
                    <Clock3 className="w-3.5 h-3.5" />
                  </Button>
                }
              />
              <PopoverContent align="start" className="w-56 space-y-3">
                <div>
                  <p className="text-sm font-semibold">Generate audit columns</p>
                  <p className="text-xs text-muted-foreground">Add common timestamp fields.</p>
                </div>
                <div className="space-y-2">
                  {AUDIT_COLUMN_OPTIONS.map(column => {
                    const exists = editingEntity.columns.some(current => current.name.toLowerCase() === column.name);
                    return (
                      <label key={column.name} className="flex items-center gap-2 text-xs">
                        <Checkbox
                          checked={auditColumnSelection[column.name]}
                          disabled={exists}
                          onCheckedChange={checked => setAuditColumnSelection(current => ({ ...current, [column.name]: checked === true }))}
                        />
                        <span className={cn(exists && 'text-muted-foreground line-through')}>{column.name}</span>
                        {exists && <span className="ml-auto text-xs text-muted-foreground">Exists</span>}
                      </label>
                    );
                  })}
                </div>
                <Button type="button" size="sm" className="w-full" onClick={generateAuditColumns}>
                  Generate selected
                </Button>
              </PopoverContent>
            </Popover>
          </div>
          <Button aria-label="Add column" 
            onClick={addColumn}
            className="size-8 rounded-full hover:shadow-card transition bg-primary text-primary-foreground hover:bg-primary/90"
            size="icon"
          >
            <Plus className="w-4 h-4" />
          </Button>
        </div>

      <section className="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-2 min-h-0">
        <div className="space-y-2">
          {[...editingEntity.columns].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)).map((col) => (
            <Card
              key={col.id}
              data-column-id={col.id}
              className={cn(
                'gap-1 p-2 bg-muted/50 border border-border shadow-none hover:border-primary/30 transition',
                draggedColumnId === col.id && 'opacity-50',
                dropTarget?.id === col.id && dropTarget.position === 'before' && 'border-t-2 border-t-primary',
                dropTarget?.id === col.id && dropTarget.position === 'after' && 'border-b-2 border-b-primary',
              )}
            >
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label={`Drag ${col.name} to reorder`}
                  title="Drag to reorder"
                  onPointerDown={(event) => handleColumnPointerDown(event, col.id)}
                  onPointerMove={handleColumnPointerMove}
                  onPointerUp={(event) => handleColumnPointerUp(event, col.id)}
                  onPointerCancel={clearColumnDrag}
                  className="h-7 w-6 shrink-0 touch-none select-none cursor-grab rounded-sm text-muted-foreground hover:bg-primary/10 hover:text-primary active:cursor-grabbing"
                >
                  <GripVertical className="mx-auto h-4 w-4" />
                </button>

                <Input
                  aria-label={`Name of column ${col.name}`}
                  ref={(el) => {
                    if (el && col.id === lastAddedIdRef.current) {
                      el.focus();
                      el.select();
                      lastAddedIdRef.current = null;
                    }
                  }}
                  placeholder="Column name"
                  value={col.name}
                  onChange={(e) => updateColumnLocal(col.id, { name: e.target.value }, withColumn(col.id, { name: e.target.value.trim() }))}
                  onBlur={(e) => updateColumnSync(col.id, { name: e.target.value.trim() })}
                  className="h-8 min-w-0 flex-1 text-xs font-bold bg-card border-border focus-visible:ring-1 transition-colors"
                />
                <Button
                  aria-label="Delete column"
                  variant="ghost"
                  size="icon"
                  onClick={() => setConfirmModal({
                    isOpen: true,
                    title: 'Delete Column',
                    message: `Are you sure you want to delete the column "${col.name}"?`,
                    onConfirm: () => {
                      deleteColumn(col.id);
                      setConfirmModal(prev => ({ ...prev, isOpen: false }));
                    }
                  })}
                  className="size-8 text-destructive hover:text-destructive hover:bg-destructive/10 shrink-0"
                  title="Delete column"
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>

              <div className={cn(
                "grid gap-1",
                supportsNumericPrecision(col.type)
                  ? "grid-cols-[minmax(0,1fr)_3.75rem_3.75rem_2rem_2rem_2rem]"
                  : supportsColumnLength(col.type)
                    ? "grid-cols-[minmax(0,1fr)_3.75rem_2rem_2rem_2rem]"
                    : "grid-cols-[minmax(0,1fr)_2rem_2rem_2rem]"
              )}>
                <ColumnTypeSelect
                  value={col.type}
                  onValueChange={(value) => updateColumnSync(col.id, { type: value }, true)}
                  className="min-w-0"
                />

                {supportsColumnLength(col.type) && (
                  <Input
                    aria-label={`Maximum length of ${col.name}`}
                    type="number"
                    min={1}
                    value={col.max_length ?? ''}
                    onChange={(e) => {
                      const typed = { max_length: optionalInt(e.target.value) };
                      updateColumnLocal(col.id, typed, withColumn(col.id, typed));
                    }}
                    onBlur={(e) => updateColumnSync(col.id, { max_length: optionalInt(e.target.value) })}
                    placeholder="Max"
                    className="h-8 px-2 text-xs bg-card border-border"
                  />
                )}

                {supportsNumericPrecision(col.type) && (
                  <>
                  <Input
                    aria-label={`Precision of ${col.name}`}
                    type="number"
                    min={1}
                    value={col.numeric_precision ?? ''}
                    onChange={(e) => {
                      const typed = { numeric_precision: optionalInt(e.target.value) };
                      updateColumnLocal(col.id, typed, withColumn(col.id, typed));
                    }}
                    onBlur={(e) => updateColumnSync(col.id, { numeric_precision: optionalInt(e.target.value) })}
                    placeholder="Prec"
                    className="h-8 px-2 text-xs bg-card border-border"
                  />
                  <Input
                    aria-label={`Scale of ${col.name}`}
                    type="number"
                    min={0}
                    value={col.numeric_scale ?? ''}
                    onChange={(e) => {
                      const typed = { numeric_scale: optionalInt(e.target.value) };
                      updateColumnLocal(col.id, typed, withColumn(col.id, typed));
                    }}
                    onBlur={(e) => updateColumnSync(col.id, { numeric_scale: optionalInt(e.target.value) })}
                    placeholder="Scale"
                    className="h-8 px-2 text-xs bg-card border-border"
                  />
                  </>
                )}

                <Button
                  variant={col.is_pk ? "default" : "outline"}
                  size="icon"
                  onClick={() => updateColumnSync(col.id, { is_pk: !col.is_pk }, true)}
                  className={cn(
                    "size-8 transition-colors",
                    col.is_pk ? "bg-primary hover:bg-primary/90 text-primary-foreground" : "text-muted-foreground hover:text-foreground bg-card"
                  )}
                  title={col.is_pk ? COLUMN_HINTS.primaryKeyOn : COLUMN_HINTS.primaryKeyOff}
                  aria-label={`Primary key: ${col.name}`}
                  aria-pressed={Boolean(col.is_pk)}
                >
                  <Key className="w-3.5 h-3.5" />
                </Button>

                <Button
                  variant={!col.is_nullable ? "default" : "outline"}
                  size="icon"
                  onClick={() => updateColumnSync(col.id, { is_nullable: !Boolean(col.is_nullable) }, true)}
                  className={cn(
                    "size-8 transition-colors",
                    !col.is_nullable ? "bg-primary hover:bg-primary/90 text-primary-foreground" : "text-muted-foreground hover:text-foreground bg-card"
                  )}
                  title={col.is_nullable ? COLUMN_HINTS.requiredOff : COLUMN_HINTS.requiredOn}
                  aria-label={`Required: ${col.name}`}
                  aria-pressed={!col.is_nullable}
                >
                  {col.is_nullable ? <X className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                </Button>

                <Popover
                  open={openAttributeColumnId === col.id}
                  onOpenChange={(open) => {
                    setOpenAttributeColumnId(open ? col.id : null);
                    // Esc removes the fields before they lose the focus.
                    if (!open) sendWaitingEdit();
                  }}
                >
                  <PopoverTrigger
                    render={
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        aria-expanded={openAttributeColumnId === col.id}
                        className={cn(
                          "size-8 transition-colors",
                          openAttributeColumnId === col.id
                            ? "border-primary bg-primary text-primary-foreground hover:bg-primary/90"
                            : "text-muted-foreground hover:text-foreground bg-card",
                          col.comment && openAttributeColumnId !== col.id && "border-primary/60",
                        )}
                        title="More column settings: unique, default value, comment"
                        aria-label={`More settings: ${col.name}`}
                      >
                        <MoreHorizontal className="w-3.5 h-3.5" />
                      </Button>
                    }
                  />
                  <PopoverContent align="end" side="left" className="w-72 space-y-2">
                    <Label className="text-xs font-semibold">Column settings</Label>
                    <div className="space-y-0.5">
                      <label className="flex items-center gap-2 text-xs">
                        <Checkbox
                          checked={Boolean(col.is_unique)}
                          onCheckedChange={(checked) => updateColumnSync(col.id, { is_unique: checked === true }, true)}
                        />
                        Unique
                      </label>
                      <p className="pl-6 text-xs leading-snug text-muted-foreground">{COLUMN_HINTS.unique}</p>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`default-${col.id}`} className="text-xs text-muted-foreground">Default value</Label>
                      <p className="text-xs leading-snug text-muted-foreground">{COLUMN_HINTS.defaultValue}</p>
                      <Input
                        id={`default-${col.id}`}
                        value={col.default_value ?? (Boolean(col.is_nullable) ? 'NULL' : '')}
                        onChange={(e) => updateColumnLocal(col.id, { default_value: e.target.value }, withColumn(col.id, { default_value: e.target.value.trim() || null }))}
                        onBlur={(e) => updateColumnSync(col.id, { default_value: e.target.value.trim() || null })}
                        placeholder="NULL, 0, CURRENT_TIMESTAMP, 'pending'"
                        className="h-8 text-sm"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`comment-${col.id}`} className="text-xs text-muted-foreground">Comment</Label>
                      <p className="text-xs leading-snug text-muted-foreground">{COLUMN_HINTS.comment}</p>
                      <Textarea
                        id={`comment-${col.id}`}
                        value={col.comment || ''}
                        onChange={(e) => updateColumnLocal(col.id, { comment: e.target.value }, withColumn(col.id, { comment: e.target.value.trim() }))}
                        onBlur={(e) => updateColumnSync(col.id, { comment: e.target.value.trim() })}
                        placeholder="Add a comment"
                        className="min-h-20 resize-y text-sm"
                      />
                    </div>
                  </PopoverContent>
                </Popover>
              </div>

              {col.type === 'ENUM' && (
                <Input
                  aria-label={`Values of ${col.name}`}
                  type="text"
                  value={col.enum_values || ''}
                  onChange={(e) => updateColumnLocal(col.id, { enum_values: e.target.value })}
                  onBlur={() => syncWithParent(editingEntity)}
                  placeholder="Enum values: active, inactive..."
                  className="h-8 text-xs bg-card border-border"
                />
              )}

            </Card>
          ))}
          <div ref={scrollRef} />
        </div>
      </section>
      </>
      )}

      <ConfirmModal
        isOpen={confirmModal.isOpen}
        title={confirmModal.title}
        message={confirmModal.message}
        onConfirm={confirmModal.onConfirm}
        onCancel={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
      />
    </div>
  );
}
