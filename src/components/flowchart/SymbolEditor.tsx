import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { Edge } from '@xyflow/react';
import { ChevronRight, Spline, Trash2 } from 'lucide-react';
import { leaveOnKeys } from '@/components/diagram/RelationshipEditor';
import { Field, LabelledButton } from '@/components/diagram/table-editor/fields';
import { PanelHeader } from '@/components/diagram/table-editor/TableEditorHeader';
import { Badge } from '@/components/ui/badge';
import { CutName } from '@/components/ui/cut-name';
import { Input } from '@/components/ui/input';
import type { FlowchartEdits } from '@/hooks/useFlowchartEdits';
import type { FlowchartPanels } from '@/hooks/useFlowchartPanels';
import { useWaitingText } from '@/hooks/useWaitingText';
import type { WaitingEditRef } from '@/hooks/useWaitingTableEdit';
import { canStartGroup, connectorLabel, symbolName, type FlowchartSymbol } from '@/lib/flowchart-links';
import { cn } from '@/lib/utils';
import { SYMBOL_COLORS, SYMBOL_SHAPES, symbolInk, symbolShape } from './flowchartConstants';
import { FlowchartShapeIcon } from './FlowchartShapeIcon';

export const EDITOR_BODY = 'custom-scrollbar grid min-h-0 flex-1 grid-cols-1 content-start gap-3.5 overflow-y-auto px-3 pt-0.5 pb-3.5 max-md:px-4 @min-[30rem]/panel:grid-cols-2 @min-[30rem]/panel:gap-x-5';
const FOCUS = 'outline-none focus-visible:ring-3 focus-visible:ring-ring/45';

interface SymbolEditorProps {
  symbol: FlowchartSymbol;
  nodes: FlowchartSymbol[];
  edges: Edge[];
  panels: FlowchartPanels;
  /** Left out when the file cannot be changed: the panel then only says what the symbol is. */
  edits?: FlowchartEdits;
  waitingEditRef: WaitingEditRef;
  onConnect: (from: string) => void;
}

/** One symbol: its text and looks, and the steps before and after it. */
export function SymbolEditor({ symbol, nodes, edges, panels, edits, waitingEditRef, onConnect }: SymbolEditorProps) {
  const kind = symbolShape(symbol.data.shape);
  const before = edges.filter(({ target }) => target === symbol.id);
  const after = edges.filter(({ source }) => source === symbol.id);
  const steps = (title: string, connectors: Edge[], side: 'source' | 'target') => (
    <div role="group" aria-label={title} className="grid min-w-0 content-start gap-1.75">
      <h3 className="text-sm leading-tight font-medium">{title}</h3>
      {connectors.map(edge => {
        const name = symbolName(nodes.find(({ id }) => id === edge[side])), label = connectorLabel(edge);
        return (
          <button key={edge.id} type="button" aria-label={label ? `${name}, ${label}` : name} onClick={() => edits ? panels.openConnector(edge.id) : panels.openSymbol(edge[side])}
            className={cn('flex h-9.5 w-full items-center gap-2 rounded-tile border border-border bg-inset-surface px-3 text-left text-sm hover:bg-foreground/4 pointer-coarse:h-11', FOCUS)}>
            <CutName name={name} className="flex-1" />
            {label && <Badge variant="secondary" className="max-w-28"><span className="truncate">{label}</span></Badge>}
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          </button>
        );
      })}
      {connectors.length === 0 && <p className="text-[13px] text-muted-foreground">The flow ends here.</p>}
    </div>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader title="Symbol" back={{ label: 'Back to symbols', onClick: () => panels.openList('symbols') }} close={{ label: 'Close symbol editor', onClick: panels.closePanel }} />
      <div data-name-tips="left" className={EDITOR_BODY}>
        {edits ? <SymbolFields symbol={symbol} edits={edits} waitingEditRef={waitingEditRef} isAdded={panels.addedId === symbol.id} /> : (
          <div className="col-span-full flex items-center gap-3 px-1">
            <FlowchartShapeIcon shape={kind.shape} color={symbol.data.color} className="size-6" />
            <div className="min-w-0"><p className="font-medium wrap-anywhere">{symbolName(symbol)}</p><p className="text-[13px] text-muted-foreground">{kind.name}</p></div>
          </div>
        )}
        {before.length > 0 && steps('Comes after', before, 'source')}
        {steps('Continues to', after, 'target')}
        {edits && <>
          <LabelledButton label="Connect to another symbol" disabled={nodes.length < 2} onClick={() => onConnect(symbol.id)} className="col-span-full w-full"><Spline /></LabelledButton>
          <LabelledButton label="Delete symbol" variant="destructive" onClick={() => edits.deleteSymbols([symbol.id])} className="col-span-full w-full"><Trash2 /></LabelledButton>
          {symbol.data.section && <LabelledButton label="Delete group" variant="destructive" onClick={() => edits.deleteGroup(symbol.data.section!)} className="col-span-full w-full"><Trash2 /></LabelledButton>}
        </>}
      </div>
    </div>
  );
}

function SymbolFields({ symbol, edits, waitingEditRef, isAdded }: { symbol: FlowchartSymbol; edits: FlowchartEdits; waitingEditRef: WaitingEditRef; isAdded: boolean }) {
  const fieldId = useId();
  const { id, data } = symbol;
  const label = useWaitingText(data.label ?? '', text => edits.updateSymbol(id, { label: text }) as Promise<void | boolean>, waitingEditRef);
  const group = useWaitingText(data.section ?? '', text => edits.renameGroup(id, text) as Promise<void | boolean>, waitingEditRef);
  const labelRef = useRef<HTMLInputElement>(null);
  // Typing names a new symbol at once.
  useEffect(() => { if (isAdded) labelRef.current?.select(); }, [isAdded]);
  const shape = symbolShape(data.shape).shape;
  const ink = symbolInk(data.color);
  // A color from a template or the AI Assistant stays one of the choices.
  const colors = SYMBOL_COLORS.some(({ color }) => symbolInk(color) === ink) ? SYMBOL_COLORS : [...SYMBOL_COLORS, { name: 'Current color', color: data.color }];
  return <>
    <Field label="Text" htmlFor={`${fieldId}-text`}>
      <Input id={`${fieldId}-text`} ref={labelRef} autoComplete="off" value={label.text} onChange={event => label.type(event.target.value)} onBlur={label.leave} onKeyDown={leaveOnKeys} />
    </Field>
    {canStartGroup(symbol) && (
      <Field label="Group title" htmlFor={`${fieldId}-group`}>
        <Input id={`${fieldId}-group`} autoComplete="off" value={group.text} onChange={event => group.type(event.target.value)} onBlur={group.leave} onKeyDown={leaveOnKeys} aria-describedby={`${fieldId}-group-help`} />
        <p id={`${fieldId}-group-help`} className="px-0.5 text-[13px] leading-snug text-muted-foreground">Names the flow that starts here.</p>
      </Field>
    )}
    <Field label={<span id={`${fieldId}-shape`}>Shape</span>} className="col-span-full">
      <Choices labelledBy={`${fieldId}-shape`} className="grid grid-cols-4 gap-1.5 @min-[30rem]/panel:grid-cols-8">
        {SYMBOL_SHAPES.map(option => (
          <button key={option.shape} type="button" role="radio" aria-checked={option.shape === shape} tabIndex={option.shape === shape ? 0 : -1} onClick={() => edits.updateSymbol(id, { shape: option.shape })}
            className={cn('flex h-15 flex-col items-center justify-center gap-1 rounded-menu bg-muted px-0.5 text-center text-xs leading-tight hover:bg-foreground/10 aria-checked:inset-ring-2 aria-checked:inset-ring-primary', FOCUS)}>
            <FlowchartShapeIcon shape={option.shape} />{option.name}
          </button>
        ))}
      </Choices>
    </Field>
    <Field label={<span id={`${fieldId}-color`}>Color</span>} className="col-span-full">
      <Choices labelledBy={`${fieldId}-color`} className="flex flex-wrap justify-between gap-y-1.5 @min-[30rem]/panel:justify-start @min-[30rem]/panel:gap-x-4">
        {colors.map(({ name, color }) => {
          const isChosen = symbolInk(color) === ink;
          return (
            <button key={name} type="button" role="radio" aria-label={name} title={name} aria-checked={isChosen} tabIndex={isChosen ? 0 : -1} onClick={() => edits.updateSymbol(id, { color })}
              className={cn('grid size-7 place-items-center rounded-full pointer-coarse:size-9', FOCUS)}>
              <span className={cn('size-5.5 rounded-full', isChosen && 'ring-2 ring-current ring-offset-2 ring-offset-pane')} style={{ backgroundColor: symbolInk(color), color: symbolInk(color) }} />
            </button>
          );
        })}
      </Choices>
    </Field>
  </>;
}

/** A group of `role="radio"` buttons: Tab goes to the chosen one, the arrow keys choose another. */
function Choices({ labelledBy, className, children }: { labelledBy: string; className: string; children: ReactNode }) {
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const options = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
    const next = options[(options.indexOf(document.activeElement as HTMLElement) + step + options.length) % options.length];
    next.focus();
    next.click();
  };
  return <div role="radiogroup" aria-labelledby={labelledBy} onKeyDown={move} className={className}>{children}</div>;
}
