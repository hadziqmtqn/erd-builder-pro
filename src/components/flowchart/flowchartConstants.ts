import { DEFAULT_FLOWCHART_COLOR } from './flowchartColors';

export const COLOR_PALETTE = [
  DEFAULT_FLOWCHART_COLOR, '#6366f1', '#8b5cf6', '#ef4444', '#eab308',
  '#22c55e', '#a855f7', '#ec4899', '#0ea5e9'
];

export const SHAPE_LABELS: Record<string, string> = {
  rectangle: 'Rectangle (Process)',
  oval: 'Oval (Start/End)',
  diamond: 'Diamond (Decision)',
  parallelogram: 'Parallelogram (Input/Output)',
  database: 'Cylinder (Database)',
  document: 'Document',
  cloud: 'Cloud (External System)',
  circle: 'Circle (Connector)'
};

export const LINE_STYLE_LABELS: Record<string, string> = {
  solid: 'Solid Line',
  dashed: 'Dashed Line'
};

export const ARROW_STYLE_LABELS: Record<string, string> = {
  end: 'Arrow at End',
  start: 'Arrow at Start (Reverse)',
  both: 'Arrows Both Ends',
  none: 'No Arrows (Line only)'
};
