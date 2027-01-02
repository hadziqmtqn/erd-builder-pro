import { useMemo, useRef } from 'react';
import type { Edge } from '@xyflow/react';
import { ChevronRight, Pencil, X } from 'lucide-react';
import { Count, Empty, ListSearch, ROW, ROW_BUTTON } from '@/components/diagram/ERDPanelList';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CutName } from '@/components/ui/cut-name';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { FlowchartPanels, FlowchartTab } from '@/hooks/useFlowchartPanels';
import { useScrollActiveRowIntoView } from '@/hooks/useScrollActiveRowIntoView';
import { connectorLabel, symbolName, type FlowchartSymbol } from '@/lib/flowchart-links';
import { symbolShape } from './flowchartConstants';
import { FlowchartShapeIcon } from './FlowchartShapeIcon';

interface FlowchartPanelListProps {
  nodes: FlowchartSymbol[];
  edges: Edge[];
  panels: FlowchartPanels;
  canEdit: boolean;
  onShowSymbol: (id: string) => void;
}

/** What the panel shows while nothing is being edited: every symbol and every connector of the file. */
export function FlowchartPanelList({ nodes, edges, panels, canEdit, onShowSymbol }: FlowchartPanelListProps) {
  return (
    <>
      <div className="flex shrink-0 items-center gap-2 px-3 pt-3 pb-2">
        <Tabs value={panels.tab} onValueChange={value => panels.setTab(value as FlowchartTab)} className="min-w-0 flex-1">
          <TabsList aria-label="Symbols and connectors" className="w-full">
            <TabsTrigger value="symbols">Symbols <Count>{nodes.length}</Count></TabsTrigger>
            <TabsTrigger value="connectors">Connectors <Count>{edges.length}</Count></TabsTrigger>
          </TabsList>
        </Tabs>
        <Button type="button" variant="ghost" size="icon" aria-label="Close panel" title="Close" onClick={panels.closePanel} className="size-7.5 shrink-0 rounded-full pointer-coarse:size-11"><X /></Button>
      </div>
      {panels.tab === 'symbols'
        ? <SymbolRows nodes={nodes} panels={panels} canEdit={canEdit} onShow={onShowSymbol} />
        : <ConnectorRows nodes={nodes} edges={edges} onOpen={panels.openConnector} />}
    </>
  );
}

function SymbolRows({ nodes, panels, canEdit, onShow }: { nodes: FlowchartSymbol[]; panels: FlowchartPanels; canEdit: boolean; onShow: (id: string) => void }) {
  const { search, setSearch, pointedId, openSymbol } = panels;
  const text = search.trim().toLowerCase();
  const symbols = text ? nodes.filter(node => symbolName(node).toLowerCase().includes(text)) : nodes;
  const listRef = useRef<HTMLDivElement>(null);
  useScrollActiveRowIntoView(listRef);
  return (
    <>
      <ListSearch label="Search symbols" value={search} onChange={setSearch} />
      <div ref={listRef} data-name-tips="left" className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {symbols.map(node => {
          const name = symbolName(node), kind = symbolShape(node.data.shape);
          const Icon = canEdit ? Pencil : ChevronRight;
          return (
            <div key={node.id} className={`${ROW} pr-1 hover:bg-foreground/4 has-[[aria-current]]:bg-muted`}>
              <button type="button" aria-label={`${name}, ${kind.name}`} aria-current={node.id === pointedId || undefined} onClick={() => onShow(node.id)} className={ROW_BUTTON}>
                <FlowchartShapeIcon shape={kind.shape} color={node.data.color} />
                <CutName name={name} className="flex-1 font-medium" />
                <span className="shrink-0 pr-1 pl-2 text-xs text-muted-foreground">{kind.name}</span>
              </button>
              <Button type="button" variant="ghost" size="icon" aria-label={canEdit ? `Edit symbol ${name}` : `Details of ${name}`} title={canEdit ? 'Edit symbol' : 'Details'} onClick={() => openSymbol(node.id)} className="size-7.5 shrink-0 rounded-full text-muted-foreground pointer-coarse:size-11"><Icon /></Button>
            </div>
          );
        })}
        {symbols.length === 0 && <Empty>{nodes.length > 0 ? 'No symbol has that text.' : canEdit ? 'No symbols yet. Add one from the canvas.' : 'This file has no symbols yet.'}</Empty>}
      </div>
    </>
  );
}

function ConnectorRows({ nodes, edges, onOpen }: { nodes: FlowchartSymbol[]; edges: Edge[]; onOpen: (id: string) => void }) {
  const names = useMemo(() => new Map(nodes.map(node => [node.id, symbolName(node)])), [nodes]);
  return (
    <div data-name-tips="left" className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pb-3">
      {edges.map(edge => {
        const from = names.get(edge.source) ?? 'Untitled', to = names.get(edge.target) ?? 'Untitled', label = connectorLabel(edge);
        return (
          <button key={edge.id} type="button" aria-label={`${from} to ${to}${label ? `, ${label}` : ''}`} onClick={() => onOpen(edge.id)}
            className="flex min-h-13 w-full items-center gap-2 rounded-lg px-1 py-1.5 text-left text-sm outline-none hover:bg-foreground/4 focus-visible:ring-3 focus-visible:ring-ring/45 focus-visible:ring-inset">
            <span className="grid min-w-0 flex-1 leading-snug">
              <CutName name={from} className="font-medium" />
              <span className="flex min-w-0 gap-1 text-[13px] text-muted-foreground"><span aria-hidden="true">→</span><CutName name={to} /></span>
            </span>
            {label && <Badge variant="secondary" className="max-w-24"><span className="truncate">{label}</span></Badge>}
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          </button>
        );
      })}
      {edges.length === 0 && <Empty>No connectors yet.</Empty>}
    </div>
  );
}
