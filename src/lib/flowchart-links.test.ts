import { describe, expect, it } from 'vitest';
import { arrowOf, canStartGroup, connectorSides, describeConnector, groupMembers, groupTitles, isDashed, newConnector, nextSymbolPosition, symbolName, symbolRect, withArrow, withDashes, withLabel, type FlowchartSymbol } from './flowchart-links';

const symbol = (id: string, x: number, y: number, data: Record<string, unknown> = {}) =>
  ({ id, position: { x, y }, width: 100, height: 60, data: { label: id, shape: 'rectangle', color: '#6b7280', ...data } }) as FlowchartSymbol;
const rect = (x: number, y: number) => ({ x, y, width: 100, height: 60 });
const line = (source: string, target: string) => newConnector(`${source}-${target}`, { source, target, sourceHandle: 'bottom', targetHandle: 'top' });

describe('ERD-014.8 the place of a symbol', () => {
  it('uses the drawn size, and an estimate before that', () => {
    expect(symbolRect({ ...symbol('a', 1, 2), measured: { width: 180, height: 90 } })).toEqual({ x: 1, y: 2, width: 180, height: 90 });
    expect(symbolRect({ ...symbol('a', 1, 2), width: undefined, height: undefined }).width).toBeGreaterThan(0);
  });
  it('puts the first symbol in the middle of the view', () => {
    expect(nextSymbolPosition([], { width: 100, height: 60 }, { x: 300, y: 200 })).toEqual({ x: 250, y: 170 });
  });
  it('puts the next one below all others, centred under the last', () => {
    const { x, y } = nextSymbolPosition([symbol('low', 400, 500), symbol('last', 0, 0)], { width: 140, height: 80 }, { x: 0, y: 0 });
    expect(x).toBe(-20);
    expect(y).toBeGreaterThan(560);
  });
});

describe('ERD-014.8 a connector', () => {
  it.each([
    ['below', rect(0, 200), 'bottom', 'top'], ['below and to the right', rect(300, 200), 'right', 'top'], ['beside, right', rect(300, 0), 'right', 'left'],
    ['beside, left', rect(-300, 0), 'left', 'right'], ['above', rect(0, -200), 'right', 'right'],
  ])('leaves from the side that faces a symbol %s', (_, to, sourceHandle, targetHandle) => {
    expect(connectorSides(rect(0, 0), to)).toEqual({ sourceHandle, targetHandle });
  });
  it('keeps its arrow when the line changes, and the line when the arrow changes', () => {
    const edge = line('a', 'b');
    const dashed = { ...edge, ...withDashes(edge, true) };
    expect([isDashed(dashed), arrowOf(dashed)]).toEqual([true, 'end']);
    for (const arrow of ['start', 'both', 'none', 'end'] as const) {
      const next = { ...dashed, ...withArrow(dashed, arrow) };
      expect([isDashed(next), arrowOf(next)]).toEqual([true, arrow]);
    }
    expect(isDashed({ ...dashed, ...withDashes(dashed, false) })).toBe(false);
  });
  it('reads an animated line of an older version as dashed', () => expect(isDashed({ ...line('a', 'b'), animated: true })).toBe(true));
  it('drops an empty label', () => expect({ ...line('a', 'b'), label: 'Yes', ...withLabel('') }.label).toBeUndefined());
  it('says what it means', () => {
    expect(describeConnector('In stock?', 'Pay', 'Yes')).toBe('When the answer to In stock is Yes, continue to Pay.');
    expect(describeConnector('Cart', 'Pay', '')).toBe('After Cart, continue to Pay.');
  });
});

describe('ERD-014.8 groups', () => {
  const symbols = [symbol('a', 0, 0, { section: 'One' }), symbol('b', 0, 0), symbol('c', 0, 0), symbol('d', 0, 0, { section: 'Two' })];
  it('names each group once', () => expect(groupTitles([...symbols, symbol('e', 0, 0, { section: 'One' })])).toEqual(['One', 'Two']));
  it('holds everything that follows its start, also in a loop', () => {
    expect([...groupMembers(symbols, [line('a', 'b'), line('b', 'c'), line('c', 'a')], 'One')].sort()).toEqual(['a', 'b', 'c']);
    expect(groupMembers(symbols, [], 'Gone').size).toBe(0);
  });
  it('can start at a Start symbol, or at one that has a title already', () => {
    expect(['Start', 'start again', 'Pay'].map(label => canStartGroup(symbol('x', 0, 0, { label })))).toEqual([true, true, false]);
    expect(canStartGroup(symbols[0])).toBe(true);
  });
  it('names a symbol without text', () => expect(symbolName(symbol('x', 0, 0, { label: ' ' }))).toBe('Untitled'));
});
