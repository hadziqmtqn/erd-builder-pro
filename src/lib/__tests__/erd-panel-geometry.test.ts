import { describe, expect, it } from 'vitest';
import { coveredByRightPanel, moveIntoView, panelLimits, panelSide, panelSize } from '../erd-panel-geometry';

const alone = { isPhone: false, isSplit: false };

describe('ERD-014.3 place of the panel', () => {
  it('lies beside the canvas when the area of the file has room for both, and below it otherwise', () => {
    expect(panelSide(900, alone)).toBe('right');
    expect(panelSide(899, alone)).toBe('bottom');
  });

  it('needs more room when two files are open', () => {
    expect(panelSide(1099, { ...alone, isSplit: true })).toBe('bottom');
    expect(panelSide(1100, { ...alone, isSplit: true })).toBe('right');
  });

  it('is a sheet on a phone', () => {
    expect(panelSide(390, { ...alone, isPhone: true })).toBe('sheet');
  });
});

describe('ERD-014.3 size of the panel', () => {
  const area = { width: 1400, height: 800 };

  it('starts at 340 px and can be dragged to 560 px', () => {
    expect(panelSize('right', area, null)).toBe(340);
    expect(panelSize('right', area, 900)).toBe(560);
    expect(panelSize('right', area, 100)).toBe(340);
  });

  it('leaves 480 px of the canvas', () => {
    expect(panelSize('right', { width: 950, height: 800 }, 560)).toBe(950 - 10 - 480);
    expect(panelLimits('right', { width: 800, height: 800 })).toEqual({ min: 340, max: 340 });
  });

  it('takes 46% of the height below the canvas, and leaves 200 px of the canvas', () => {
    expect(panelSize('bottom', area, null)).toBe(368);
    expect(panelSize('bottom', area, 9999)).toBe(800 - 10 - 200);
    expect(panelSize('bottom', area, 10)).toBe(180);
  });
});

describe('moveIntoView', () => {
  const canvas = { width: 1000, height: 800 };

  it('moves nothing when the table is in sight', () => {
    expect(moveIntoView({ x: 400, y: 200, width: 220, height: 160 }, canvas)).toEqual({ x: 0, y: 0 });
  });

  it('moves a table at an edge just inside, and above the toolbar', () => {
    expect(moveIntoView({ x: 900, y: 700, width: 220, height: 160 }, canvas)).toEqual({ x: 1000 - 16 - 1120, y: 800 - 72 - 860 });
    expect(moveIntoView({ x: -100, y: -50, width: 220, height: 160 }, canvas)).toEqual({ x: 116, y: 66 });
  });

  it('moves it above a sheet', () => {
    expect(moveIntoView({ x: 400, y: 300, width: 220, height: 160 }, canvas, 400)).toEqual({ x: 0, y: 400 - 16 - 460 });
  });

  it('shows the top left part of a table that does not fit', () => {
    expect(moveIntoView({ x: 300, y: 100, width: 220, height: 900 }, canvas)).toEqual({ x: 0, y: -84 });
  });
});

describe('coveredByRightPanel', () => {
  const pane = { x: 0, y: 0, width: 1000, height: 800 };

  it('counts what the open drawer hides, unless hardly anything of the pane is left', () => {
    expect(coveredByRightPanel(pane, { x: 600, y: 0, width: 400, height: 800 })).toBe(400);
    expect(coveredByRightPanel(pane, { x: 1000, y: 0, width: 0, height: 800 })).toBe(0);
    expect(coveredByRightPanel(pane, { x: 100, y: 0, width: 900, height: 800 })).toBe(0);
  });
});
