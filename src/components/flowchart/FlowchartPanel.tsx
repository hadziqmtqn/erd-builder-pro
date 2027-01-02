import type { Edge } from '@xyflow/react';
import { ERDPanel } from '@/components/diagram/ERDPanel';
import type { ERDPanelPlace } from '@/hooks/useERDPanelPlace';
import type { FlowchartEdits } from '@/hooks/useFlowchartEdits';
import type { FlowchartPanels } from '@/hooks/useFlowchartPanels';
import type { WaitingEditRef } from '@/hooks/useWaitingTableEdit';
import type { FlowchartSymbol } from '@/lib/flowchart-links';
import { ConnectorEditor } from './ConnectorEditor';
import { FlowchartPanelList } from './FlowchartPanelList';
import { SymbolEditor } from './SymbolEditor';

interface FlowchartPanelProps {
  nodes: FlowchartSymbol[];
  edges: Edge[];
  panels: FlowchartPanels;
  place: ERDPanelPlace;
  /** Left out when the file cannot be changed. */
  edits?: FlowchartEdits;
  waitingEditRef: WaitingEditRef;
  onShowSymbol: (id: string) => void;
  onConnect: (from: string) => void;
}

/** The one panel of a flowchart. A key for each item: the fields of the one that leaves save what was typed in them. */
export function FlowchartPanel({ nodes, edges, panels, place, edits, waitingEditRef, onShowSymbol, onConnect }: FlowchartPanelProps) {
  const { symbol, connector, panelRef } = panels;
  return (
    <ERDPanel label={symbol ? 'Symbol' : connector ? 'Connector' : 'Symbols and connectors'} place={place} panelRef={panelRef}>
      {symbol ? <SymbolEditor key={symbol.id} symbol={symbol} nodes={nodes} edges={edges} panels={panels} edits={edits} waitingEditRef={waitingEditRef} onConnect={onConnect} />
        : connector ? <ConnectorEditor key={connector.id} connector={connector} nodes={nodes} panels={panels} edits={edits} waitingEditRef={waitingEditRef} />
          : <FlowchartPanelList nodes={nodes} edges={edges} panels={panels} canEdit={edits !== undefined} onShowSymbol={onShowSymbol} />}
    </ERDPanel>
  );
}
