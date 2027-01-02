import { describe, expect, it } from 'vitest';
import type { Viewport } from '@xyflow/react';
import { fitTables, openingViewport, showsATable, showTable } from '../erd-fit';

const canvas = { width: 1000, height: 700 };
const phone = { width: 390, height: 600 };
const table = (x: number, y: number, height = 200) => ({ x, y, width: 220, height });
const onScreen = ({ x, y, width, height }: ReturnType<typeof table>, view: Viewport) =>
  ({ left: x * view.zoom + view.x, right: (x + width) * view.zoom + view.x, top: y * view.zoom + view.y, bottom: (y + height) * view.zoom + view.y });

describe('ERD-014.3 zoom that fits the tables', () => {
  it('shows every table above the toolbar', () => {
    const tables = [table(0, 0), table(1500, 900), table(-400, 300)];
    const view = fitTables(tables, canvas)!;
    for (const place of tables.map(item => onScreen(item, view))) {
      expect(place.left).toBeGreaterThanOrEqual(20);
      expect(place.right).toBeLessThanOrEqual(980);
      expect(place.top).toBeGreaterThanOrEqual(28);
      expect(place.bottom).toBeLessThanOrEqual(700 - 84 + 0.001);
    }
  });

  it('does not blow up a small file', () => {
    expect(fitTables([table(0, 0)], canvas)?.zoom).toBe(1.1);
  });

  it('gives nothing without tables or before the canvas has a size', () => {
    expect(fitTables([], canvas)).toBeNull();
    expect(fitTables([table(0, 0)], { width: 0, height: 0 })).toBeNull();
  });
});

describe('ERD-014.3 how a file opens on a phone', () => {
  const tables = [table(0, 0), table(700, 300), table(1500, 900)];

  it('shows the table in the middle when all together would be too small to read', () => {
    const view = openingViewport(tables, phone, true)!;
    expect(view.zoom).toBeGreaterThan(0.9);
    const middle = onScreen(tables[1], view);
    expect(middle.left).toBeGreaterThanOrEqual(20);
    expect(middle.right).toBeLessThanOrEqual(370);
  });

  it('shows all tables when they can be read', () => {
    expect(openingViewport([table(0, 0), table(0, 260)], phone, true)).toEqual(fitTables([table(0, 0), table(0, 260)], phone));
  });

  it('keeps the name of a very high table in sight', () => {
    const high = [table(0, 0), table(700, 300, 2000), table(1500, 2400)];
    expect(onScreen(high[1], openingViewport(high, phone, true)!).top).toBeCloseTo(28);
  });
});

describe('showTable', () => {
  it('zooms in far enough to read the table, and never out', () => {
    expect(showTable(table(0, 0), canvas, 0.3).zoom).toBe(0.9);
    expect(showTable(table(0, 0), canvas, 1.4).zoom).toBe(1.4);
  });

  it('puts it above a sheet', () => {
    expect(onScreen(table(500, 500), showTable(table(500, 500), phone, 1, 320)).bottom).toBeLessThanOrEqual(600 - 320);
  });
});

describe('showsATable', () => {
  it('is false for the empty part of a canvas', () => {
    expect(showsATable([table(0, 0)], phone, { x: 0, y: 0, zoom: 1 })).toBe(true);
    expect(showsATable([table(0, 0)], phone, { x: 500, y: 0, zoom: 1 })).toBe(false);
  });
});
