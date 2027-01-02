import { toast } from 'sonner';
import { scrollBehavior } from '@/lib/appearance';
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { Clock, Plus } from 'lucide-react';
import { Entity, Column } from '../types';
import { cn } from '../lib/utils';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import TableCodePanel from './diagram/TableCodePanel';
import { columnRow, type ColumnEditor } from './diagram/table-editor/column-row';
import { LabelledButton } from './diagram/table-editor/fields';
import { newColumnName } from '@/lib/column-names';
import { normalizeColumnDefault, supportsColumnLength, supportsNumericPrecision, updateColumn } from '@/lib/column-metadata';
import { reorderColumns } from '@/lib/reorder-columns';
import { colorChoices } from '@/lib/table-colors';
import { fitTableDetails } from '@/lib/table-details';
import { useEditingEntity, type RefusedName } from '@/hooks/useEditingEntity';
import type { WaitingEditRef } from '@/hooks/useWaitingTableEdit';

const DEFAULT_VARCHAR_LENGTH = 255;
const AUDIT_COLUMNS = ['created_at', 'updated_at'];
/** What `focusRef` holds for the name of the table; otherwise it is the id of a column. */
const TABLE_NAME = 'table-name';

type EditorTab = 'columns' | 'relationships' | 'code';
export interface TableActions {
  /** The table as the editor shows it, with the name that is being typed. */
  table: Entity;
  onDelete: () => void;
  onKeysFirst: () => void;
}

interface PropertiesPanelProps {
  selectedEntity: Entity | null;
  onUpdateEntity: (entity: Entity, options?: { immediate?: boolean }) => void;
  /** Holds the edit that waits here, for an app that must send it before it leaves the file. */
  waitingEditRef?: WaitingEditRef;
  onDeleteEntity: (id: string) => void;
  /** Shows the columns only, without the tabs for relationships and code. */
  propertiesOnly?: boolean;
  renderHeader?: (actions: TableActions) => ReactNode;
  /** What the Relationships tab shows. */
  relationships?: ReactNode;
  /** The open column, so that the canvas can mark its row. */
  onOpenColumn?: (columnId: string | null) => void;
  /** A refused name that the user wants to edit again: its field opens with that text. */
  refusedName?: RefusedName | null;
  onEditAgain?: (refused: RefusedName) => void;
}

/**
 * The table editor: the name and the color of a table, and its columns. Every field shows its text with `typeText`, so
 * that text is saved however its field is left (BUG-188).
 */
export default function PropertiesPanel({
  selectedEntity,
  onUpdateEntity,
  waitingEditRef,
  onDeleteEntity,
  propertiesOnly = false,
  renderHeader,
  relationships,
  onOpenColumn,
  refusedName,
  onEditAgain,
}: PropertiesPanelProps) {
  const { editingEntity, typeText, syncWithParent, cancelPendingSync, sendWaitingEdit } = useEditingEntity(selectedEntity, onUpdateEntity, waitingEditRef, onEditAgain);
  const [tab, setTab] = useState<EditorTab>('columns');
  const [openColumnId, setOpenColumnId] = useState<string | null>(null);
  const [draggedColumnId, setDraggedColumnId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<ColumnEditor['drag']['target']>(null);
  const dragRef = useRef<{ id: string; target: typeof dropTarget } | null>(null);
  const draggedRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollToEndRef = useRef(false);
  const focusRef = useRef<string | null>(null);

  // Scroll to a column that is added here, not when Undo or a reload brings one back
  useEffect(() => {
    if (!scrollToEndRef.current) return;
    scrollToEndRef.current = false;
    requestAnimationFrame(() => {
      scrollRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: 'nearest' });
    });
  }, [editingEntity?.columns]);

  const openColumn = (columnId: string | null) => {
    setOpenColumnId(columnId);
    onOpenColumn?.(columnId);
  };

  useEffect(() => {
    if (!refusedName || !editingEntity || refusedName.tableId !== editingEntity.id) return;
    const { columnId, name } = refusedName;
    if (columnId && !editingEntity.columns.some(({ id }) => id === columnId)) return;
    setTab('columns');
    focusRef.current = columnId ?? TABLE_NAME;
    if (!columnId) return typeText({ ...editingEntity, name });
    openColumn(columnId);
    typeColumn(columnId, { name }, { name: name.trim() });
  }, [refusedName]);

  if (!selectedEntity || !editingEntity) return null;

  const sortedColumns = [...editingEntity.columns].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  const nextSortOrder = () => editingEntity.columns.reduce((max, column) => Math.max(max, column.sort_order || 0), -1) + 1;
  const addColumns = (added: Column[]) => {
    scrollToEndRef.current = true;
    syncWithParent({ ...editingEntity, columns: [...editingEntity.columns, ...added] }, true);
  };

  const addColumn = () => {
    const column: Column = {
      id: Math.random().toString(36).substring(2, 11),
      name: newColumnName(editingEntity.columns),
      type: 'VARCHAR',
      max_length: DEFAULT_VARCHAR_LENGTH,
      is_pk: false,
      is_nullable: true,
      default_value: 'NULL',
      sort_order: nextSortOrder(),
    };
    focusRef.current = column.id;
    openColumn(column.id);
    addColumns([column]);
  };

  const addAuditColumns = () => {
    const names = new Set(editingEntity.columns.map(column => column.name.toLowerCase()));
    const missing = AUDIT_COLUMNS.filter(name => !names.has(name));
    if (missing.length === 0) return toast.info('This table already has created_at and updated_at');
    const first = nextSortOrder();
    addColumns(missing.map((name, index) => ({
      id: crypto.randomUUID(), name, type: 'TIMESTAMP', is_pk: false, is_nullable: false,
      default_value: normalizeColumnDefault(null, false), sort_order: first + index,
    })));
  };

  const moveKeysFirst = () => {
    const keysFirst = [...sortedColumns.filter(({ is_pk }) => is_pk), ...sortedColumns.filter(({ is_pk }) => !is_pk)];
    syncWithParent({ ...editingEntity, columns: keysFirst.map((column, index) => ({ ...column, sort_order: index })) }, true);
  };

  const withColumn = (columnId: string, updates: Partial<Column>) => updateColumn(editingEntity, columnId, updates);

  /** Shows text that is still being typed; `left` is what leaving the field sends, the same as its `onBlur`. */
  function typeColumn(columnId: string, typed: Partial<Column>, left?: Partial<Column>) {
    typeText({
      ...editingEntity!,
      columns: editingEntity!.columns.map(column => column.id === columnId ? { ...column, ...typed } : column),
    }, left && updateColumn(editingEntity!, columnId, left));
  }

  const saveColumn = (columnId: string, updates: Partial<Column>, isClick = false) => {
    if ('type' in updates) {
      const current = editingEntity.columns.find(({ id }) => id === columnId);
      updates = {
        ...updates,
        ...(/^varchar$/i.test(String(updates.type)) && current?.max_length == null && { max_length: DEFAULT_VARCHAR_LENGTH }),
        ...(!supportsColumnLength(updates.type) && { max_length: null }),
        ...(!supportsNumericPrecision(updates.type) && { numeric_precision: null, numeric_scale: null }),
      };
    }
    syncWithParent(withColumn(columnId, updates), isClick);
  };

  const deleteColumn = (columnId: string) => {
    const columns = editingEntity.columns.filter(({ id }) => id !== columnId);
    if (openColumnId === columnId) openColumn(null);
    syncWithParent({ ...editingEntity, ...fitTableDetails(editingEntity, columns), columns }, true);
    // At once: the message with Undo follows the click, and an edit that comes next would take that Undo.
    sendWaitingEdit();
  };

  const moveColumn = (columnId: string, target: NonNullable<typeof dropTarget>) => {
    const columns = reorderColumns(editingEntity.columns, columnId, target.id, target.position);
    if (columns) syncWithParent({ ...editingEntity, columns }, true);
  };
  const endDrag = () => {
    dragRef.current = null;
    setDropTarget(null);
    setDraggedColumnId(null);
  };
  const drag: ColumnEditor['drag'] = {
    id: draggedColumnId,
    target: dropTarget,
    onPointerDown: (event, columnId) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      dragRef.current = { id: columnId, target: null };
      draggedRef.current = false;
    },
    onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
      const dragged = dragRef.current;
      if (!dragged) return;
      event.preventDefault();
      const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-column-id]');
      const id = row?.dataset.columnId;
      if (!row || !id || (id === dragged.id && !draggedRef.current)) return;
      draggedRef.current = true;
      const rect = row.getBoundingClientRect();
      dragged.target = { id, position: event.clientY < rect.top + rect.height / 2 ? 'before' : 'after' };
      setDraggedColumnId(dragged.id);
      setDropTarget(dragged.target);
    },
    onPointerUp: (event, columnId) => {
      event.preventDefault();
      const target = dragRef.current?.target;
      if (target) moveColumn(columnId, target);
      endDrag();
    },
    onPointerCancel: endDrag,
    // The handle lies over the icon of the row, so a click on it opens the column as well.
    // The click that ends a drag does not. Enter and Space have no pointer, so their `detail` is 0.
    onClick: (event, columnId) => { if (!draggedRef.current || event.detail === 0) editor.setOpen(columnId); },
    onKeyDown: (event, columnId) => {
      const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const target = sortedColumns[sortedColumns.findIndex(({ id }) => id === columnId) + step];
      if (target) moveColumn(columnId, { id: target.id, position: step < 0 ? 'before' : 'after' });
    },
  };

  /** Enter saves the text and stays in the field. Esc saves it and leaves the field. */
  const handleFieldKeys = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.currentTarget.blur();
    } else if (event.key === 'Enter' && event.currentTarget.tagName === 'INPUT') {
      event.preventDefault();
      sendWaitingEdit();
    }
  };
  const focusField = (field: string, element: HTMLInputElement | null) => {
    if (!element || focusRef.current !== field) return;
    focusRef.current = null;
    element.focus();
    element.select();
  };

  const editor: ColumnEditor = {
    openId: openColumnId,
    setOpen: columnId => {
      openColumn(columnId);
      // The fields of the column that closes are removed before they lose the focus.
      sendWaitingEdit();
    },
    type: typeColumn,
    save: saveColumn,
    saveShown: () => syncWithParent(editingEntity),
    remove: deleteColumn,
    onKeyDown: handleFieldKeys,
    focusName: focusField,
    drag,
  };

  return (
    <div className="@container/panel relative flex h-full min-h-0 flex-1 flex-col">
      {renderHeader?.({
        table: editingEntity,
        onKeysFirst: moveKeysFirst,
        onDelete: () => { cancelPendingSync(); onDeleteEntity(editingEntity.id); },
      })}
      <div className="custom-scrollbar grid min-h-0 flex-1 grid-cols-1 content-start gap-3.5 overflow-y-auto px-3 pt-0.5 pb-3.5 max-md:px-4">
        <div className="grid gap-3.5 @min-[30rem]/panel:grid-cols-[minmax(0,1fr)_auto] @min-[30rem]/panel:items-center">
          {/* On a phone the field takes the place of the title. */}
          <div className={cn('grid gap-1.75', renderHeader && 'max-md:absolute max-md:top-1 max-md:right-26 max-md:left-14')}>
            <Label htmlFor={`table-${editingEntity.id}-name`} className={cn('leading-tight @min-[30rem]/panel:sr-only', renderHeader && 'max-md:sr-only')}>Table name</Label>
            <Input
              id={`table-${editingEntity.id}-name`}
              ref={element => focusField(TABLE_NAME, element)}
              autoComplete="off"
              spellCheck={false}
              value={editingEntity.name}
              onChange={event => typeText({ ...editingEntity, name: event.target.value })}
              onBlur={() => syncWithParent(editingEntity)}
              onKeyDown={handleFieldKeys}
              data-table-name-input={editingEntity.id}
            />
          </div>
          <div role="group" aria-label="Theme color" className="flex justify-between gap-3 px-1 py-1 pointer-coarse:gap-1 @min-[30rem]/panel:justify-start">
            {colorChoices(editingEntity.color).map(({ name, value }) => {
              const isOn = value.toLowerCase() === editingEntity.color?.toLowerCase();
              return (
                <button
                  key={value}
                  type="button"
                  aria-label={name}
                  title={name}
                  aria-pressed={isOn}
                  onClick={() => syncWithParent({ ...editingEntity, color: value }, true)}
                  className="group/swatch grid size-6 shrink-0 place-items-center rounded-full outline-none pointer-coarse:h-11 pointer-coarse:w-9 pointer-coarse:@min-[30rem]/panel:w-11"
                >
                  <span
                    className={cn('size-6 rounded-full ring-offset-2 ring-offset-pane group-focus-visible/swatch:ring-3 group-focus-visible/swatch:ring-ring/55', isOn && 'ring-2 ring-(--swatch)')}
                    style={{ backgroundColor: value, '--swatch': value } as CSSProperties}
                  />
                </button>
              );
            })}
          </div>
        </div>

        {!propertiesOnly && (
          <Tabs value={tab} onValueChange={value => { sendWaitingEdit(); setTab(value as EditorTab); }}>
            <TabsList aria-label="Table editor" className="w-full">
              <TabsTrigger value="columns">Columns</TabsTrigger>
              <TabsTrigger value="relationships">Relationships</TabsTrigger>
              <TabsTrigger value="code">Code</TabsTrigger>
            </TabsList>
          </Tabs>
        )}

        {tab === 'columns' && <>
          {sortedColumns.length > 0 && (
            <div data-name-tips="left" className="rounded-tile border border-border bg-inset-surface">
              {sortedColumns.map((column, index) => columnRow(column, index, editor))}
            </div>
          )}
          <div ref={scrollRef} className="grid grid-cols-2 gap-2">
            <LabelledButton label="Add column" onClick={addColumn}><Plus /></LabelledButton>
            <LabelledButton label="Audit columns" title="Adds created_at and updated_at" onClick={addAuditColumns}><Clock /></LabelledButton>
          </div>
        </>}
        {tab === 'relationships' && relationships}
        {tab === 'code' && <TableCodePanel entity={editingEntity} />}
      </div>
    </div>
  );
}
