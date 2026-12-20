import { describe, expect, it } from 'vitest';
import { DRAG_HANDLE_SIZE, emptyBlockLine, firstLineOffset } from './block-drag-handle';

describe('BUG-133 Notes block drag handle position', () => {
  it('centres the handle on a tall first line, such as a heading, instead of the block top', () => {
    // An h2 whose text line starts 4 px below the block top and is 48 px tall.
    expect(firstLineOffset(100, 104, 48)).toBe(4 + (48 - DRAG_HANDLE_SIZE) / 2);
  });

  it('moves the handle up when the line is shorter than the handle', () => {
    expect(firstLineOffset(100, 100, 16)).toBe(-4);
  });

  it('places an empty block line below its top padding and border', () => {
    expect(emptyBlockLine({ paddingTop: '8px', borderTopWidth: '1px', lineHeight: '28px', fontSize: '16px' })).toEqual({ top: 9, height: 28 });
  });

  it('falls back to 1.2 × the font size when the line-height is normal', () => {
    expect(emptyBlockLine({ paddingTop: '0px', borderTopWidth: '0px', lineHeight: 'normal', fontSize: '20px' })).toEqual({ top: 0, height: 24 });
  });
});
