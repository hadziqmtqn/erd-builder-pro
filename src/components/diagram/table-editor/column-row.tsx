import type { FocusEvent, KeyboardEvent, MouseEvent, PointerEvent } from 'react';
import { GripVertical, StickyNote, Trash2 } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { CutName } from '@/components/ui/cut-name';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { commonDefaults, isNumberedByDatabase } from '@/lib/column-defaults';
import { supportsColumnLength, supportsNumericPrecision } from '@/lib/column-metadata';
import { typeLabel } from '@/lib/column-type-names';
import { cn } from '@/lib/utils';
import type { Column } from '@/types';
import { columnIcon } from '../column-icon';
import { ColumnTypePicker } from './ColumnTypePicker';
import { CommonValues, Field, LabelledButton, SwitchRow } from './fields';

export interface ColumnEditor {
  openId: string | null;
  setOpen: (columnId: string | null) => void;
  /** Shows text that is still being typed. `left` is what the field sends when it is left; without it that is the text itself. */
  type: (columnId: string, typed: Partial<Column>, left?: Partial<Column>) => void;
  /** Sends an edit: at once when a field is left, and after a moment with `isClick`. */
  save: (columnId: string, updates: Partial<Column>, isClick?: boolean) => void;
  /** Sends the table as it is shown. */
  saveShown: () => void;
  remove: (columnId: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  /** Gives the focus to the name of a column that was just added, or whose name has to be typed again. */
  focusName: (columnId: string, field: HTMLInputElement | null) => void;
  drag: {
    id: string | null;
    target: { id: string; position: 'before' | 'after' } | null;
    onPointerDown: (event: PointerEvent<HTMLButtonElement>, columnId: string) => void;
    onPointerMove: (event: PointerEvent<HTMLButtonElement>) => void;
    onPointerUp: (event: PointerEvent<HTMLButtonElement>, columnId: string) => void;
    onPointerCancel: () => void;
    onClick: (event: MouseEvent<HTMLButtonElement>, columnId: string) => void;
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, columnId: string) => void;
  };
}

const optionalInt = (value: string) => {
  const parsed = Number.parseInt(value.trim(), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};

/**
 * One column of the table editor: a row, and its fields in place when it is open. It is a function and not a component,
 * so that every field is part of what `PropertiesPanel` returns, where its tests read it.
 */
export function columnRow(column: Column, index: number, editor: ColumnEditor) {
  const { id, name } = column;
  const isOpen = editor.openId === id;
  const Icon = columnIcon(column);
  const field = (part: string) => `column-${id}-${part}`;
  const numberField = (part: 'max_length' | 'numeric_precision' | 'numeric_scale', label: string, placeholder: string, className: string) => (
    <Field key={part} label={label} htmlFor={field(part)} className={cn('shrink-0', className)}>
      <Input
        id={field(part)}
        inputMode="numeric"
        autoComplete="off"
        value={column[part] ?? ''}
        placeholder={placeholder}
        onChange={event => { const typed = { [part]: optionalInt(event.target.value) }; editor.type(id, typed, typed); }}
        onBlur={event => editor.save(id, { [part]: optionalInt(event.target.value) })}
        onKeyDown={editor.onKeyDown}
        className="tabular-nums"
      />
    </Field>
  );
  const isNumbered = isNumberedByDatabase(column);
  const defaults = commonDefaults(column, Boolean(column._is_fk));
  const leaveDefault = (value: string) => ({ default_value: value.trim() || null });
  const { target } = editor.drag;

  return (
    <Collapsible
      key={id}
      data-column-id={id}
      open={isOpen}
      onOpenChange={open => editor.setOpen(open ? id : null)}
      className={cn(
        'group/column relative',
        index > 0 && !isOpen && 'border-t border-border',
        isOpen && 'rounded-tile border border-input bg-pane',
        editor.drag.id === id && 'opacity-50',
      )}
    >
      {target?.id === id && <span aria-hidden="true" className={cn('absolute inset-x-0 z-10 h-0.5 bg-info', target.position === 'before' ? '-top-px' : '-bottom-px')} />}
      <CollapsibleTrigger
        render={
          <button
            type="button"
            aria-label={`More settings: ${name}, ${typeLabel(column)}`}
            className={cn(
              'flex h-9.5 w-full items-center gap-2 px-3 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/45 focus-visible:ring-inset pointer-coarse:h-11',
              index === 0 && 'rounded-t-tile', isOpen ? 'rounded-t-tile' : 'hover:bg-foreground/4 group-last/column:rounded-b-tile',
            )}
          />
        }
      >
        <Icon aria-hidden="true" className={cn('size-3.75 shrink-0 text-muted-foreground', !isOpen && 'pointer-fine:group-hover/column:opacity-0')} />
        <CutName name={name} className="flex-1 font-medium" />
        {column.comment && <StickyNote aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />}
        <span className="shrink-0 pl-2 font-mono text-[11.5px] text-muted-foreground">{typeLabel(column)}</span>
      </CollapsibleTrigger>
      {!isOpen && (
        <button
          type="button"
          aria-label={`Drag ${name} to reorder`}
          title="Drag to reorder"
          onPointerDown={event => editor.drag.onPointerDown(event, id)}
          onPointerMove={editor.drag.onPointerMove}
          onPointerUp={event => editor.drag.onPointerUp(event, id)}
          onPointerCancel={editor.drag.onPointerCancel}
          onClick={event => editor.drag.onClick(event, id)}
          onKeyDown={event => editor.drag.onKeyDown(event, id)}
          className="absolute top-0 left-0 grid h-full w-9 cursor-grab touch-none place-items-center rounded-tile text-muted-foreground outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/45 focus-visible:ring-inset active:cursor-grabbing"
        >
          <GripVertical className="size-4 opacity-0 pointer-fine:group-hover/column:opacity-100" />
        </button>
      )}
      <CollapsibleContent className="grid gap-3 px-3 pt-0.5 pb-3 @min-[30rem]/panel:grid-cols-2 @min-[30rem]/panel:gap-x-5">
        <Field label="Column name" htmlFor={field('name')}>
          <Input
            id={field('name')}
            ref={element => editor.focusName(id, element)}
            autoComplete="off"
            spellCheck={false}
            placeholder="Column name"
            value={name}
            onChange={event => editor.type(id, { name: event.target.value }, { name: event.target.value.trim() })}
            onBlur={(event: FocusEvent<HTMLInputElement>) => editor.save(id, { name: event.target.value.trim() })}
            onKeyDown={editor.onKeyDown}
          />
        </Field>
        <div className="flex min-w-0 gap-2.5">
          <Field label="Type" htmlFor={field('type')} className="flex-1">
            <ColumnTypePicker id={field('type')} label={`Type of ${name}`} value={column.type} onValueChange={type => editor.save(id, { type }, true)} />
          </Field>
          {supportsColumnLength(column.type) && numberField('max_length', 'Length', 'Max', 'w-23')}
          {supportsNumericPrecision(column.type) && [
            numberField('numeric_precision', 'Precision', 'Prec', 'w-18'),
            numberField('numeric_scale', 'Scale', 'Scale', 'w-16'),
          ]}
        </div>
        {column.type === 'ENUM' && (
          <Field label="Allowed values" htmlFor={field('values')}>
            <Input
              id={field('values')}
              autoComplete="off"
              spellCheck={false}
              value={column.enum_values || ''}
              placeholder="Enum values: active, inactive"
              onChange={event => editor.type(id, { enum_values: event.target.value })}
              onBlur={editor.saveShown}
              onKeyDown={editor.onKeyDown}
            />
          </Field>
        )}
        <Field label="Default value" htmlFor={field('default')}>
          <div className="relative">
            <Input
              id={field('default')}
              autoComplete="off"
              spellCheck={false}
              disabled={isNumbered}
              value={isNumbered ? '' : column.default_value ?? (column.is_nullable ? 'NULL' : '')}
              placeholder={isNumbered ? 'Counts up by itself' : "NULL, 0, 'pending'"}
              onChange={event => editor.type(id, { default_value: event.target.value }, leaveDefault(event.target.value))}
              onBlur={event => editor.save(id, leaveDefault(event.target.value))}
              onKeyDown={editor.onKeyDown}
              className={cn(defaults.length > 1 && 'pr-8.5 pointer-coarse:pr-11')}
            />
            {defaults.length > 1 && <CommonValues values={defaults} onPick={value => editor.save(id, { default_value: value }, true)} />}
          </div>
        </Field>
        <div className="-mx-1 divide-y divide-border">
          <SwitchRow aria-label={`Primary key: ${name}`} checked={Boolean(column.is_pk)} onClick={() => editor.save(id, { is_pk: !column.is_pk }, true)}>Primary key</SwitchRow>
          <SwitchRow aria-label={`Required: ${name}`} checked={!column.is_nullable} onClick={() => editor.save(id, { is_nullable: !column.is_nullable }, true)}>Required</SwitchRow>
          <SwitchRow aria-label={`Unique: ${name}`} checked={Boolean(column.is_unique)} onCheckedChange={is_unique => editor.save(id, { is_unique }, true)}>Unique</SwitchRow>
        </div>
        <Field label="Comment" htmlFor={field('comment')}>
          <Textarea
            id={field('comment')}
            rows={2}
            value={column.comment || ''}
            placeholder="Add a comment"
            onChange={event => editor.type(id, { comment: event.target.value }, { comment: event.target.value.trim() })}
            onBlur={event => editor.save(id, { comment: event.target.value.trim() })}
            onKeyDown={editor.onKeyDown}
            className="field-sizing-content max-h-40 min-h-15 resize-none wrap-anywhere"
          />
        </Field>
        <LabelledButton label="Delete column" title="Delete column" variant="destructive" onClick={() => editor.remove(id)} className="col-span-full w-full"><Trash2 /></LabelledButton>
      </CollapsibleContent>
    </Collapsible>
  );
}
