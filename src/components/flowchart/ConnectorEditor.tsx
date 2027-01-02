import { useId } from 'react';
import type { Edge } from '@xyflow/react';
import { Trash2 } from 'lucide-react';
import { leaveOnKeys } from '@/components/diagram/RelationshipEditor';
import { Field, LabelledButton } from '@/components/diagram/table-editor/fields';
import { PanelHeader } from '@/components/diagram/table-editor/TableEditorHeader';
import { CutName } from '@/components/ui/cut-name';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { FlowchartEdits } from '@/hooks/useFlowchartEdits';
import type { FlowchartPanels } from '@/hooks/useFlowchartPanels';
import { useWaitingText } from '@/hooks/useWaitingText';
import type { WaitingEditRef } from '@/hooks/useWaitingTableEdit';
import { arrowOf, connectorLabel, describeConnector, isDashed, symbolName, withArrow, withDashes, type ArrowStyle, type FlowchartSymbol } from '@/lib/flowchart-links';
import { EDITOR_BODY } from './SymbolEditor';

const ARROWS: [ArrowStyle, string][] = [['end', 'End'], ['start', 'Start'], ['both', 'Both'], ['none', 'None']];

interface ConnectorEditorProps {
  connector: Edge;
  nodes: FlowchartSymbol[];
  panels: FlowchartPanels;
  /** Left out when the file cannot be changed. */
  edits?: FlowchartEdits;
  waitingEditRef: WaitingEditRef;
}

/** One connector: the two symbols, what it says, and its looks. */
export function ConnectorEditor({ connector, nodes, panels, edits, waitingEditRef }: ConnectorEditorProps) {
  const from = symbolName(nodes.find(({ id }) => id === connector.source)), to = symbolName(nodes.find(({ id }) => id === connector.target));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader title="Connector" back={{ label: 'Back to connectors', onClick: () => panels.openList('connectors') }} close={{ label: 'Close connector editor', onClick: panels.closePanel }} />
      <div data-name-tips="left" className={EDITOR_BODY}>
        <div className="grid content-start gap-2">
          <div className="overflow-hidden rounded-tile border border-border bg-inset-surface">
            {([['From', connector.source, from], ['To', connector.target, to]] as const).map(([role, id, name], index) => (
              <button key={role} type="button" onClick={() => panels.openSymbol(id)} aria-label={`${role}: ${name}`}
                className={`flex h-9.5 w-full items-center gap-2 px-3 text-sm outline-none hover:bg-foreground/4 focus-visible:ring-3 focus-visible:ring-ring/45 focus-visible:ring-inset pointer-coarse:h-11 ${index > 0 ? 'rounded-b-tile border-t border-border' : 'rounded-t-tile'}`}>
                <span className="text-muted-foreground">{role}</span>
                <CutName name={name} className="ml-auto pl-4 font-medium" />
              </button>
            ))}
          </div>
          <p role="status" className="px-1 text-[13px] leading-snug text-muted-foreground wrap-anywhere">{describeConnector(from, to, connectorLabel(connector))}</p>
        </div>
        {edits && <ConnectorFields connector={connector} edits={edits} waitingEditRef={waitingEditRef} />}
      </div>
    </div>
  );
}

function ConnectorFields({ connector, edits, waitingEditRef }: { connector: Edge; edits: FlowchartEdits; waitingEditRef: WaitingEditRef }) {
  const fieldId = useId();
  const label = useWaitingText(connectorLabel(connector), text => edits.labelConnector(connector.id, text) as Promise<void | boolean>, waitingEditRef);
  return <>
    <Field label="Text on the line" htmlFor={`${fieldId}-text`}>
      <Input id={`${fieldId}-text`} autoComplete="off" placeholder="Yes, No, 1, 2" value={label.text} onChange={event => label.type(event.target.value)} onBlur={label.leave} onKeyDown={leaveOnKeys} />
    </Field>
    <Field label={<span id={`${fieldId}-line`}>Line</span>}>
      <Tabs value={isDashed(connector) ? 'dashed' : 'solid'} onValueChange={value => edits.updateConnector(connector.id, withDashes(connector, value === 'dashed'))}>
        <TabsList aria-labelledby={`${fieldId}-line`} className="w-full"><TabsTrigger value="solid">Solid</TabsTrigger><TabsTrigger value="dashed">Dashed</TabsTrigger></TabsList>
      </Tabs>
    </Field>
    <Field label={<span id={`${fieldId}-arrow`}>Arrow</span>}>
      <Tabs value={arrowOf(connector)} onValueChange={value => edits.updateConnector(connector.id, withArrow(connector, value as ArrowStyle))}>
        <TabsList aria-labelledby={`${fieldId}-arrow`} className="w-full">{ARROWS.map(([value, name]) => <TabsTrigger key={value} value={value}>{name}</TabsTrigger>)}</TabsList>
      </Tabs>
    </Field>
    <LabelledButton label="Delete connector" variant="destructive" onClick={() => edits.deleteConnector(connector.id)} className="col-span-full w-full"><Trash2 /></LabelledButton>
  </>;
}
