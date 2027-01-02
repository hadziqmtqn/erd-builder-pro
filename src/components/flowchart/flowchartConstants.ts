import { DEFAULT_FLOWCHART_COLOR } from './flowchartColors';
import type { FlowchartShape } from '../FlowchartNode';

/** The symbols of a flowchart, by what they mean. The size is the one a new symbol gets. */
export const SYMBOL_SHAPES: { shape: FlowchartShape; name: string; width: number; height: number }[] = [
  { shape: 'rectangle', name: 'Process', width: 140, height: 80 },
  { shape: 'oval', name: 'Start or end', width: 174, height: 80 },
  { shape: 'diamond', name: 'Decision', width: 130, height: 130 },
  { shape: 'parallelogram', name: 'Input or output', width: 206, height: 80 },
  { shape: 'database', name: 'Database', width: 140, height: 100 },
  { shape: 'document', name: 'Document', width: 140, height: 90 },
  { shape: 'cloud', name: 'External system', width: 194, height: 90 },
  { shape: 'circle', name: 'Connector', width: 110, height: 110 },
];
/** A shape that this version does not know is drawn as a rectangle. */
export const symbolShape = (shape: string | undefined) => SYMBOL_SHAPES.find(item => item.shape === shape) ?? SYMBOL_SHAPES[0];

export const SYMBOL_COLORS = [
  { name: 'Default', color: DEFAULT_FLOWCHART_COLOR },
  { name: 'Indigo', color: '#6366f1' },
  { name: 'Violet', color: '#8b5cf6' },
  { name: 'Pink', color: '#ec4899' },
  { name: 'Blue', color: '#0ea5e9' },
  { name: 'Green', color: '#22c55e' },
  { name: 'Yellow', color: '#eab308' },
  { name: 'Red', color: '#ef4444' },
];

/** The color a symbol is drawn in. The default one follows the theme. */
export const symbolInk = (color: string | undefined) => !color || color === DEFAULT_FLOWCHART_COLOR ? 'var(--flowchart-node-border)' : color;
