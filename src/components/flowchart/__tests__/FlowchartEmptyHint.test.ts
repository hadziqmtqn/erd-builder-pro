import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FlowchartEmptyHint } from '../FlowchartEmptyHint';
import * as constants from '../flowchartConstants';

describe('ERD-007.6 empty flowchart', () => {
  it('shows a first step with an Add symbol button', () => {
    const html = renderToStaticMarkup(createElement(FlowchartEmptyHint, { onAddSymbol: () => {} }));
    expect(html).toContain('Start with a symbol');
    expect(html).toContain('Add symbol');
  });

  it('no longer ships a built-in sample flowchart', () => {
    expect('initialNodes' in constants).toBe(false);
    expect('initialEdges' in constants).toBe(false);
  });
});
