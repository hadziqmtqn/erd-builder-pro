import { describe, expect, it } from 'vitest';
import { keepCanvasCenter } from './canvas-resize';

describe('keepCanvasCenter (ERD-007.4)', () => {
  const viewport = { x: 100, y: 40, zoom: 1.5 };

  it('moves the view by half the change so the middle stays in the middle', () => {
    expect(keepCanvasCenter(viewport, { width: 1200, height: 700 }, { width: 600, height: 700 })).toEqual({ x: -200, y: 40, zoom: 1.5 });
    expect(keepCanvasCenter(viewport, { width: 600, height: 700 }, { width: 1200, height: 600 })).toEqual({ x: 400, y: -10, zoom: 1.5 });
  });

  it('leaves the first measurement and an unchanged size alone', () => {
    expect(keepCanvasCenter(viewport, { width: 0, height: 0 }, { width: 600, height: 700 })).toBeNull();
    expect(keepCanvasCenter(viewport, { width: 600, height: 700 }, { width: 600.5, height: 700 })).toBeNull();
  });
});
