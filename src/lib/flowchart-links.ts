import { MarkerType, type Edge, type Node } from '@xyflow/react';
import type { FlowchartNodeData } from '@/components/FlowchartNode';
import { symbolShape } from '@/components/flowchart/flowchartConstants';
import type { PanelRect } from './erd-panel-geometry';

export type FlowchartSymbol = Node<FlowchartNodeData>;
export type ArrowStyle = 'end' | 'start' | 'both' | 'none';

const CONNECTOR_COLOR = '#b1b1b7';
/** The space between the last symbol and a new one below it. */
const NEXT_SYMBOL_GAP = 44;

export const symbolName = (symbol: { data: { label?: string } } | undefined) => symbol?.data.label?.trim() || 'Untitled';
export const connectorLabel = (edge: Pick<Edge, 'label'>) => typeof edge.label === 'string' || typeof edge.label === 'number' ? String(edge.label).trim() : '';

/** Where a symbol lies. Until it is drawn, its size is an estimate. */
export function symbolRect(symbol: FlowchartSymbol): PanelRect {
  const { width, height } = symbolShape(symbol.data.shape);
  return {
    ...symbol.position,
    width: symbol.measured?.width ?? symbol.width ?? (Number(symbol.style?.width) || width),
    height: symbol.measured?.height ?? symbol.height ?? (Number(symbol.style?.height) || height),
  };
}

/** The place of a new symbol: below all others, under the one that was added last. */
export function nextSymbolPosition(symbols: FlowchartSymbol[], size: { width: number; height: number }, center: { x: number; y: number }) {
  const last = symbols.at(-1);
  if (!last) return { x: Math.round(center.x - size.width / 2), y: Math.round(center.y - size.height / 2) };
  const rect = symbolRect(last);
  const bottom = symbols.reduce((lowest, symbol) => { const { y, height } = symbolRect(symbol); return Math.max(lowest, y + height); }, -Infinity);
  return { x: Math.round(rect.x + rect.width / 2 - size.width / 2), y: Math.round(bottom + NEXT_SYMBOL_GAP) };
}

/** The sides of two symbols that a connector between them leaves from and goes to. */
export function connectorSides(from: PanelRect, to: PanelRect): { sourceHandle: string; targetHandle: string } {
  const dx = to.x + to.width / 2 - from.x - from.width / 2;
  const dy = to.y + to.height / 2 - from.y - from.height / 2;
  const isBeside = Math.abs(dx) > (from.width + to.width) / 2;
  if (Math.abs(dy) < (from.height + to.height) / 2) return dx > 0 ? { sourceHandle: 'right', targetHandle: 'left' } : { sourceHandle: 'left', targetHandle: 'right' };
  if (to.y >= from.y + from.height) return { sourceHandle: isBeside && dx > 0 ? 'right' : 'bottom', targetHandle: 'top' };
  // A line from the top to the right would cross what lies above this step.
  if (isBeside) return dx > 0 ? { sourceHandle: 'right', targetHandle: 'bottom' } : { sourceHandle: 'top', targetHandle: 'right' };
  return { sourceHandle: 'right', targetHandle: 'right' };
}

const marker = (color = CONNECTOR_COLOR) => ({ type: MarkerType.ArrowClosed, color });
export const CONNECTOR_DEFAULTS = { type: 'smoothstep' as const, reconnectable: true, style: { stroke: CONNECTOR_COLOR }, markerEnd: marker() };

export const newConnector = (id: string, ends: Pick<Edge, 'source' | 'target' | 'sourceHandle' | 'targetHandle'>): Edge =>
  ({ ...ends, id, type: 'smoothstep', style: { stroke: CONNECTOR_COLOR }, markerEnd: marker(), animated: false });

export const isDashed = (edge: Edge) => edge.animated === true || edge.style?.strokeDasharray === '5,5';
export const arrowOf = ({ markerStart, markerEnd }: Edge): ArrowStyle => markerStart ? markerEnd ? 'both' : 'start' : markerEnd ? 'end' : 'none';

export const withDashes = (edge: Edge, dashed: boolean): Partial<Edge> => ({ animated: false, style: { ...edge.style, strokeDasharray: dashed ? '5,5' : undefined } });
export function withArrow(edge: Edge, arrow: ArrowStyle): Partial<Edge> {
  const head = marker(edge.style?.stroke);
  return { markerStart: arrow === 'start' || arrow === 'both' ? head : undefined, markerEnd: arrow === 'end' || arrow === 'both' ? head : undefined };
}
export const withLabel = (label: string): Partial<Edge> => label
  ? { label, labelBgStyle: { fill: 'var(--popover)' }, labelStyle: { fill: 'var(--popover-foreground)' } }
  : { label: undefined };

/** What a connector says, in one sentence. */
export function describeConnector(from: string, to: string, label: string) {
  return label ? `When the answer to ${from.replace(/\?$/, '')} is ${label}, continue to ${to}.` : `After ${from}, continue to ${to}.`;
}

/** The names of the groups on a canvas. A group is every symbol that can be reached from the ones with its title. */
export const groupTitles = (symbols: FlowchartSymbol[]) => [...new Set(symbols.map(({ data }) => data.section).filter((title): title is string => !!title))];

export function groupMembers(symbols: FlowchartSymbol[], edges: Edge[], title: string): Set<string> {
  const queue = symbols.filter(({ data }) => data.section === title).map(({ id }) => id);
  const members = new Set(queue);
  if (queue.length === 0) return members;
  const targets = new Map<string, string[]>();
  for (const { source, target } of edges) targets.set(source, [...targets.get(source) ?? [], target]);
  for (const id of queue) for (const target of targets.get(id) ?? []) if (!members.has(target)) { members.add(target); queue.push(target); }
  return members;
}

/** A symbol that can carry the title of a group. */
export const canStartGroup = ({ data }: FlowchartSymbol) => !!data.section || (data.label ?? '').trim().toLowerCase().includes('start');
