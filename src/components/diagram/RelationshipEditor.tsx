import { useId, type KeyboardEvent, type ReactNode } from 'react';
import type { Edge, Node } from '@xyflow/react';
import { ArrowLeftRight, ChevronDown, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { CutName } from '@/components/ui/cut-name';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useEditingEntity, type RefusedName } from '@/hooks/useEditingEntity';
import { useWaitingText } from '@/hooks/useWaitingText';
import type { WaitingEditRef } from '@/hooks/useWaitingTableEdit';
import { updateColumn } from '@/lib/column-metadata';
import { typeLabel } from '@/lib/column-type-names';
import { CARDINALITY_HINTS, describeRelationship, FK_ACTION_HINTS, type FkAction, type FkEvent } from '@/lib/erd-plain-labels';
import { actionsForRequired, relationshipEnds } from '@/lib/erd-relationship-list';
import { RELATIONSHIP_TYPES } from '@/lib/utils';
import type { Column, Entity } from '@/types';
import { PanelHeader } from './table-editor/TableEditorHeader';
import { Field, LabelledButton, SwitchRow } from './table-editor/fields';

const FK_ACTIONS: FkAction[] = ['NO ACTION', 'RESTRICT', 'CASCADE', 'SET NULL', 'SET DEFAULT'];
const readAction = (value: unknown): FkAction => {
  const action = String(value ?? '').trim().toUpperCase() as FkAction;
  return FK_ACTIONS.includes(action) ? action : 'NO ACTION';
};

export interface RelationshipActions {
  onUpdate: (edgeId: string, update: string | { data: Record<string, unknown> }) => void;
  /** Saves text at once, also while the file closes. */
  onSaveText: (edgeId: string, data: Record<string, unknown>) => void | Promise<void | boolean>;
  onMoveSide: (edgeId: string) => void;
  onDelete: (edgeId: string) => void;
  onUpdateTable: (table: Entity, options?: { immediate?: boolean }) => void | Promise<void | boolean>;
  onEditAgain: (refused: RefusedName) => void;
  onUndo?: () => void;
  waitingEditRef: WaitingEditRef;
}

interface RelationshipEditorProps {
  edge: Edge;
  nodes: Node<Entity>[];
  actions: RelationshipActions;
  onOpenTable: (id: string) => void;
  onBack: () => void;
  onClose: () => void;
}

/** The editor of one relationship: the two tables, the column that holds the link, and what happens to linked rows. */
export function RelationshipEditor({ edge, nodes, actions, onOpenTable, onBack, onClose }: RelationshipEditorProps) {
  const ends = relationshipEnds(nodes, edge);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader title="Relationship" back={{ label: 'Back to relationships', onClick: onBack }} close={{ label: 'Close relationship editor', onClick: onClose }} />
      {ends && <RelationshipForm key={`${edge.id}/${ends.child.table.id}`} edge={edge} {...ends} actions={actions} onOpenTable={onOpenTable} />}
    </div>
  );
}

interface End { table: Entity; column?: Column }

/** Enter and Esc save the text. Esc also leaves the field. */
export const leaveOnKeys = (event: KeyboardEvent<HTMLInputElement>) => {
  if (event.nativeEvent.isComposing || (event.key !== 'Escape' && event.key !== 'Enter')) return;
  event.preventDefault();
  event.stopPropagation();
  event.currentTarget.blur();
};

function RelationshipForm({ edge, child, parent, actions, onOpenTable }: { edge: Edge; child: End; parent: End; actions: RelationshipActions; onOpenTable: (id: string) => void }) {
  const fieldId = useId();
  const data = (edge.data ?? {}) as Record<string, unknown>;
  const isSelfLink = child.table.id === parent.table.id;
  const parentName = parent.table.name, childName = child.table.name;
  const cardinality = RELATIONSHIP_TYPES.find(({ shortLabel }) => shortLabel === edge.label) ?? RELATIONSHIP_TYPES[1];
  const onDelete = readAction(data.on_delete);
  const onUpdate = readAction(data.on_update);
  const [shape, whenDeleted] = describeRelationship(
    cardinality.shortLabel, { table: childName, column: child.column?.name }, { table: parentName, column: parent.column?.name }, onDelete, onUpdate,
  );

  const { editingEntity, typeText, syncWithParent } = useEditingEntity(child.table, actions.onUpdateTable, actions.waitingEditRef, actions.onEditAgain);
  const constraint = useWaitingText(String(data.constraint_name ?? ''), text => actions.onSaveText(edge.id, { constraint_name: text }), actions.waitingEditRef);
  const column = editingEntity?.columns.find(({ id }) => id === child.column?.id);
  const isRequired = Boolean(column && (column.is_pk || !column.is_nullable));

  const typeColumnName = (text: string) => {
    if (!editingEntity || !column) return;
    typeText(
      { ...editingEntity, columns: editingEntity.columns.map(item => item.id === column.id ? { ...item, name: text } : item) },
      updateColumn(editingEntity, column.id, { name: text.trim() }),
    );
  };
  const toggleRequired = () => {
    if (!editingEntity || !column || column.is_pk) return;
    // A required column cannot be emptied.
    const blocked = isRequired ? {} : actionsForRequired({ on_delete: onDelete, on_update: onUpdate });
    if (blocked.on_delete || blocked.on_update) {
      actions.onUpdate(edge.id, { data: blocked });
      toast.info(`${blocked.on_delete ? blocked.on_update ? 'Deleting and changing are' : 'Deleting is' : 'Changing is'} now blocked while rows are linked`, { description: `${column.name} is required, so the link can no longer be emptied.` });
    }
    syncWithParent(updateColumn(editingEntity, column.id, { is_nullable: isRequired }), true);
  };

  const actionSelect = (event: FkEvent, label: ReactNode, action: FkAction) => (
    <Field label={label} htmlFor={`${fieldId}-${event}`}>
      <Select value={action} onValueChange={value => actions.onUpdate(edge.id, { data: { [event]: readAction(value) } })}>
        <SelectTrigger id={`${fieldId}-${event}`} className="w-full"><SelectValue>{FK_ACTION_HINTS[event][action]} ({action})</SelectValue></SelectTrigger>
        <SelectContent>
          {FK_ACTIONS.map(option => {
            const needsEmpty = option === 'SET NULL' && isRequired;
            return (
              <SelectItem key={option} value={option} disabled={needsEmpty}>
                <span className="grid">
                  <span>{FK_ACTION_HINTS[event][option]} ({option})</span>
                  {needsEmpty && <span className="text-xs text-muted-foreground">Turn off Required first</span>}
                </span>
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
    </Field>
  );

  return (
    <div data-name-tips="left" className="custom-scrollbar grid min-h-0 flex-1 grid-cols-1 content-start gap-3.5 overflow-y-auto px-3 pt-0.5 pb-3.5 max-md:px-4 @min-[30rem]/panel:grid-cols-2 @min-[30rem]/panel:gap-x-5">
      <div className="grid content-start gap-2">
        <div className="overflow-hidden rounded-tile border border-border bg-inset-surface">
          {([['Parent', parent], ['Child', child]] as const).map(([role, { table }], index) => (
            <button key={role} type="button" onClick={() => onOpenTable(table.id)} aria-label={`${role}: ${table.name}`}
              className={`flex h-9.5 w-full items-center gap-2 px-3 text-sm outline-none hover:bg-foreground/4 focus-visible:ring-3 focus-visible:ring-ring/45 focus-visible:ring-inset pointer-coarse:h-11 ${index > 0 ? 'rounded-b-tile border-t border-border' : 'rounded-t-tile'}`}>
              <span className="text-muted-foreground">{role}</span>
              <span className="ml-auto flex min-w-0 items-center gap-2 pl-4 font-medium">
                <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: table.color }} />
                <CutName name={table.name} />
              </span>
            </button>
          ))}
        </div>
        <div role="status" className="grid gap-1 px-1 text-[13px] leading-snug wrap-anywhere">
          <p>{shape}</p>
          <p className="text-muted-foreground">{whenDeleted}</p>
        </div>
      </div>

      {column && (
        <Field label={<span className="flex min-w-0 whitespace-pre"><span className="shrink-0">Column in </span><CutName name={childName} /></span>} htmlFor={`${fieldId}-column`}>
          <Input
            id={`${fieldId}-column`}
            data-link-column={edge.id}
            autoComplete="off"
            spellCheck={false}
            value={column.name}
            onChange={event => typeColumnName(event.target.value)}
            onBlur={event => editingEntity && syncWithParent(updateColumn(editingEntity, column.id, { name: event.target.value.trim() }))}
            onKeyDown={event => {
              // Link tables leaves the focus here. Until something is typed, there is no text to undo.
              if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z' && column.name === child.column?.name) {
                event.preventDefault();
                actions.onUndo?.();
              } else leaveOnKeys(event);
            }}
          />
          {parent.column && <p className="px-0.5 text-[13px] leading-snug text-muted-foreground wrap-anywhere">
            {typeLabel(column)}, {typeLabel(column) === typeLabel(parent.column) ? 'same as' : 'links to'} {parentName}.{parent.column.name}
          </p>}
        </Field>
      )}
      {column && (
        <SwitchRow checked={isRequired} onClick={toggleRequired} disabled={column.is_pk} title={column.is_pk ? 'A primary key is always required' : undefined}>
          <span className="min-w-0">
            <span className="block">Required</span>
            <span className="block text-[13px] leading-snug font-normal text-muted-foreground wrap-anywhere">
              {isSelfLink ? 'Every row must point to another row in this table' : `Every row in ${childName} must point to a row in ${parentName}`}
            </span>
          </span>
        </SwitchRow>
      )}

      <Field label={<span id={`${fieldId}-rows`}>How many rows link</span>}>
        <Tabs value={cardinality.shortLabel} onValueChange={value => actions.onUpdate(edge.id, String(value))}>
          <TabsList aria-labelledby={`${fieldId}-rows`} className="w-full">
            {['1:N', '1:1', 'N:M'].map(value => <TabsTrigger key={value} value={value} className="px-1">{CARDINALITY_HINTS[value]}</TabsTrigger>)}
          </TabsList>
        </Tabs>
      </Field>
      {actionSelect('on_delete', <span className="flex min-w-0 whitespace-pre"><span className="shrink-0">When a row in </span><CutName name={parentName} /><span className="shrink-0"> is deleted</span></span>, onDelete)}

      <Collapsible className="col-span-full">
        <CollapsibleTrigger render={<Button type="button" variant="ghost" size="sm" className="group/more text-muted-foreground pointer-coarse:h-11" />}>
          <ChevronDown className="transition-transform group-data-panel-open/more:rotate-180" />More options
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-3 grid gap-3.5 @min-[30rem]/panel:grid-cols-2 @min-[30rem]/panel:gap-x-5">
          <Field label="Constraint name (optional)" htmlFor={`${fieldId}-constraint`}>
            <Input
              id={`${fieldId}-constraint`}
              autoComplete="off"
              spellCheck={false}
              value={constraint.text}
              placeholder="fk_orders_user"
              onChange={event => constraint.type(event.target.value)}
              onBlur={constraint.leave}
              onKeyDown={leaveOnKeys}
            />
          </Field>
          {actionSelect('on_update', <span className="wrap-anywhere">When {parentName}{parent.column && `.${parent.column.name}`} changes</span>, onUpdate)}
          <LabelledButton label="Move Edge Side" variant="outline" onClick={() => actions.onMoveSide(edge.id)} className="col-span-full"><ArrowLeftRight /></LabelledButton>
        </CollapsibleContent>
      </Collapsible>

      <LabelledButton label="Delete relationship" variant="destructive" onClick={() => actions.onDelete(edge.id)} className="col-span-full w-full"><Trash2 /></LabelledButton>
    </div>
  );
}
