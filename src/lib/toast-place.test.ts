import { describe, expect, it } from 'vitest';
import { placeToasts, type Box } from './toast-place';

const SCREEN = { width: 1440, height: 900 };
const CANVAS: Box = { left: 280, right: 1428, top: 108, bottom: 890 };
const bar = (left: number, right: number, top: number): Box => ({ left, right, top, bottom: top + 48 });

describe('ERD-014.2 place of the messages', () => {
  it('is at the bottom of the file, over its whole width', () => {
    expect(placeToasts(CANVAS, [], null, SCREEN)).toEqual({ left: 292, width: 1124, bottom: 22 });
  });

  it('is 10 px above the toolbar', () => {
    expect(placeToasts(CANVAS, [bar(600, 1000, 830)], null, SCREEN).bottom).toBe(900 - 820);
  });

  it.each([
    ['at the top of the file', bar(600, 1000, 120)],
    ['below the file', bar(600, 1000, 895)],
    ['in the pane beside it', bar(1430, 1440, 830)],
  ])('ignores a bar %s', (_where, other) => {
    expect(placeToasts(CANVAS, [other], null, SCREEN).bottom).toBe(22);
  });

  it('stays beside the right panel, never over it', () => {
    const { left, width } = placeToasts(CANVAS, [], { left: 1044, right: 1428, top: 62, bottom: 888 }, SCREEN);
    expect(left + width).toBe(1044 - 12);
  });

  it('uses the whole screen when the panel leaves no room, as on a phone', () => {
    const phone = { width: 390, height: 844 };
    expect(placeToasts({ left: 0, right: 390, top: 56, bottom: 844 }, [], { left: 12, right: 378, top: 62, bottom: 832 }, phone)).toEqual({ left: 10, width: 370, bottom: 10 });
  });
});
