import type { ReactNode } from 'react';
import type { FlowchartShape } from '../FlowchartNode';
import { symbolInk } from './flowchartConstants';

/** The shapes that are not a box, drawn in a square of 100 that is stretched over the symbol. */
const OUTLINES: Partial<Record<FlowchartShape, string>> = {
  diamond: 'M50,2 L98,50 L50,98 L2,50 Z',
  parallelogram: 'M20,2 L98,2 L80,98 L2,98 Z',
  database: 'M2,15 C2,5 98,5 98,15 L98,85 C98,95 2,95 2,85 Z',
  document: 'M2,2 L98,2 L98,88 C74,74 58,84 50,90 C36,100 18,100 2,90 Z',
  cloud: 'M20,80 C5,80 5,60 15,50 C10,20 40,15 55,25 C65,5 95,10 95,40 C105,50 105,80 80,80 Z',
};
const CORNERS: Partial<Record<FlowchartShape, string>> = { oval: '50px', circle: '9999px' };

const DETAILS: Partial<Record<FlowchartShape, ReactNode>> = {
  database: <path d="M2,15 C2,25 98,25 98,15" fill="none" vectorEffect="non-scaling-stroke" />,
};

/** The drawing of a symbol, behind its text. `.flowchart-halo` only shows around what the panel is about (`src/index.css`). */
export function FlowchartShapeBody({ shape, color }: { shape: FlowchartShape; color: string | undefined }) {
  const ink = symbolInk(color);
  const fill = ink.startsWith('var(') ? 'var(--flowchart-node-fill)' : `color-mix(in srgb, ${ink} 12%, var(--flowchart-node-fill))`;
  const outline = OUTLINES[shape];
  if (!outline) {
    return (
      <div
        className="flowchart-box pointer-events-none absolute inset-0 transition-colors"
        style={{ background: fill, border: `1.5px solid ${ink}`, borderRadius: CORNERS[shape] ?? 'var(--radius-md)' }}
      />
    );
  }
  return (
    <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" stroke={ink} strokeWidth="1.5" strokeLinejoin="round">
      <path className="flowchart-halo" d={outline} fill="none" vectorEffect="non-scaling-stroke" />
      <path d={outline} fill={fill} vectorEffect="non-scaling-stroke" className="transition-colors" />
      {DETAILS[shape]}
    </svg>
  );
}
