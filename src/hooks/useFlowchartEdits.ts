import { useMemo, useRef } from 'react';
import type { Connection, Edge } from '@xyflow/react';
import type { FlowchartNodeData, FlowchartShape } from '@/components/FlowchartNode';
import { DEFAULT_FLOWCHART_COLOR } from '@/components/flowchart/flowchartColors';
import { symbolShape } from '@/components/flowchart/flowchartConstants';
import { autoLayoutFlowchart } from '@/lib/autoLayoutFlowchart';
import { connectorSides, groupMembers, newConnector, nextSymbolPosition, symbolName, symbolRect, withLabel, type FlowchartSymbol } from '@/lib/flowchart-links';
import { notify } from '@/lib/notify';
import { deletedToo } from './useUndoToast';
import type { FlowchartContent } from './useFlowchartContent';

const newId = () => Math.random().toString(36).substring(2, 11);
/** The AI Assistant finds a flow by the id of its Start symbol. */
const withGroupId = (data: FlowchartNodeData): FlowchartNodeData =>
  data.label.trim().toLowerCase() === 'start' && !data.groupId ? { ...data, groupId: `grp_${newId().slice(0, 6)}` } : data;

/** Every edit of a flowchart that is not made by dragging. They all start from the newest content, also while the file closes. */
export function useFlowchartEdits(content: FlowchartContent) {
  const latest = useRef(content);
  latest.current = content;
  return useMemo(() => {
    const symbols = () => latest.current.nodesRef.current;
    const connectors = () => latest.current.edgesRef.current;
    const nameOf = (id: string) => symbolName(symbols().find(symbol => symbol.id === id));
    const apply = (nextSymbols: FlowchartSymbol[], nextConnectors: Edge[]) => latest.current.apply(nextSymbols, nextConnectors);

    /** Gives the id of the new symbol. */
    const addSymbol = (shape: FlowchartShape, center: { x: number; y: number }) => {
      const size = symbolShape(shape);
      const id = newId();
      apply([...symbols(), {
        id, type: 'custom', position: nextSymbolPosition(symbols(), size, center),
        data: { label: size.name, shape, color: DEFAULT_FLOWCHART_COLOR },
      }], connectors());
      return id;
    };
    const updateSymbol = (id: string, updates: Partial<FlowchartNodeData>) => {
      const symbol = symbols().find(item => item.id === id);
      if (!symbol || Object.entries(updates).every(([key, value]) => symbol.data[key] === value)) return;
      const data = withGroupId({ ...symbol.data, ...updates });
      return apply(symbols().map(item => item === symbol ? { ...item, data } : item), connectors());
    };
    const renameGroup = (id: string, title: string) => {
      if (title && symbols().some(symbol => symbol.id !== id && symbol.data.section?.toLowerCase() === title.toLowerCase())) {
        notify.error('Group title already exists', { description: `Another group is already named "${title}". Each group must have a unique title.` });
        return;
      }
      return updateSymbol(id, { section: title || undefined });
    };
    const updateConnector = (id: string, updates: Partial<Edge>) => {
      if (!connectors().some(edge => edge.id === id)) return;
      return apply(symbols(), connectors().map(edge => edge.id === id ? { ...edge, ...updates } : edge));
    };
    const labelConnector = (id: string, label: string) => updateConnector(id, withLabel(label));

    /** Says why two symbols cannot be connected. */
    const refuses = (source: string, target: string, connectorId?: string) => {
      if (source === target) notify.info('Choose a different symbol');
      else if (connectors().some(edge => edge.id !== connectorId && edge.source === source && edge.target === target)) notify.info('These symbols are already connected');
      else return false;
      return true;
    };
    /** Gives the id of the new connector, or null when these symbols cannot be connected. */
    const connect = (source: string, target: string, handles?: { sourceHandle?: string | null; targetHandle?: string | null }) => {
      if (refuses(source, target)) return null;
      const from = symbols().find(symbol => symbol.id === source), to = symbols().find(symbol => symbol.id === target);
      if (!from || !to) return null;
      const edge = newConnector(`connector-${newId()}`, { source, target, ...(handles ?? connectorSides(symbolRect(from), symbolRect(to))) });
      apply(symbols(), [...connectors(), edge]);
      return edge.id;
    };

    /** An end of a connector was dragged to another symbol, or to another side of the same one. */
    const reconnect = (id: string, { source, target, sourceHandle, targetHandle }: Connection) => {
      const edge = connectors().find(item => item.id === id);
      const isSamePair = edge?.source === source && edge.target === target;
      if (isSamePair || !refuses(source, target, id)) void updateConnector(id, { source, target, sourceHandle, targetHandle });
    };

    /** `title` says what was deleted when it was not just these symbols. */
    const deleteSymbols = (ids: string[], title?: string) => {
      const gone = symbols().filter(symbol => ids.includes(symbol.id));
      if (gone.length === 0) return;
      const left = connectors().filter(edge => !ids.includes(edge.source) && !ids.includes(edge.target));
      const lost = deletedToo(connectors().length - left.length, 'connector');
      apply(symbols().filter(symbol => !ids.includes(symbol.id)), left);
      const { tell } = latest.current.undoToast;
      if (title) tell(title, 'deleted', [`${gone.length} symbol${gone.length === 1 ? '' : 's'}`, lost].filter(Boolean).join(', '));
      else if (gone.length === 1) tell(gone[0].data.label?.trim() || 'Symbol', 'deleted', lost);
      else tell('', `${gone.length} symbols deleted`, lost);
    };
    const deleteGroup = (title: string) => deleteSymbols([...groupMembers(symbols(), connectors(), title)], title);
    const deleteConnector = (id: string) => {
      const gone = connectors().find(edge => edge.id === id);
      if (!gone) return;
      apply(symbols(), connectors().filter(edge => edge.id !== id));
      latest.current.undoToast.tell('', 'Connector deleted', `${nameOf(gone.source)} and ${nameOf(gone.target)} stay`);
    };
    const clear = () => {
      if (symbols().length === 0 && connectors().length === 0) return;
      apply([], []);
      latest.current.undoToast.tell('', 'Canvas cleared');
    };
    const tidy = () => {
      if (symbols().length === 0) return;
      const { nodes, edges } = autoLayoutFlowchart(symbols(), connectors());
      apply(nodes, edges);
    };
    return { addSymbol, updateSymbol, renameGroup, updateConnector, labelConnector, connect, reconnect, deleteSymbols, deleteGroup, deleteConnector, clear, tidy };
  }, []);
}
export type FlowchartEdits = ReturnType<typeof useFlowchartEdits>;
