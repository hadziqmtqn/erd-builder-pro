import { describe, expect, it } from 'vitest';
import { FLOATING_TABLE_EDITOR_CLASS } from '../ERDTablePopover';

describe('BUG-112 floating table editor layer', () => {
  it('gives the floating editor its own compositing layer so WebKit keeps painting it over hovered tables', () => {
    expect(FLOATING_TABLE_EDITOR_CLASS.split(' ')).toContain('transform-gpu');
  });

  it('keeps it above the canvas', () => {
    expect(FLOATING_TABLE_EDITOR_CLASS.split(' ')).toEqual(expect.arrayContaining(['absolute', 'z-30']));
  });
});
