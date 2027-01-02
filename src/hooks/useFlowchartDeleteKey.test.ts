import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from '@/lib/testing-react';

vi.mock('@/contexts/FileSessionContext', () => ({ useEditorActive: () => () => true }));
import { useFlowchartDeleteKey } from './useFlowchartDeleteKey';

/** An element without a DOM: it knows the selectors that the hook uses, such as `a`, `.class` and `[role="button"]`. */
class Part {
  constructor(readonly tag: string, readonly parent: Part | null = null, readonly role = '', readonly className = '') {}
  matches(selectors: string): boolean {
    return selectors.split(', ').some(selector => selector === this.tag || selector === `.${this.className}` || selector === `[role="${this.role}"]`);
  }
  closest(selectors: string): Part | null { return this.matches(selectors) ? this : this.parent?.closest(selectors) ?? null; }
  contains(other: Part | null): boolean { return other === this || (!!other && this.contains(other.parent)); }
}

const body = new Part('body');
const area = new Part('div', body);
const canvas = new Part('div', area, 'application', 'react-flow');
const toolbar = new Part('div', area, 'toolbar');
const symbol = (role: string) => new Part('div', canvas, role, 'react-flow__node');
const onDelete = vi.fn();
let unmount: () => unknown;

const press = (target: Part, key = 'Backspace') => {
  const event = new Event('keydown');
  Object.defineProperties(event, { key: { value: key }, target: { value: target } });
  window.dispatchEvent(event);
  return onDelete.mock.calls.splice(0).length;
};

beforeEach(async () => {
  onDelete.mockClear();
  ({ unmount } = await run(() => useFlowchartDeleteKey(true, area as unknown as HTMLElement, onDelete)));
  Object.assign(document, { body });
});
afterEach(async () => { await unmount(); vi.unstubAllGlobals(); });

describe('ERD-014.8 Delete and Backspace in a flowchart', () => {
  it.each(['Delete', 'Backspace'])('%s deletes from the canvas, a focused symbol or connector, and the body', key => {
    for (const target of [body, canvas, symbol('group'), symbol('button'), new Part('g', canvas, 'group', 'react-flow__edge')]) {
      expect(press(target, key)).toBe(1);
    }
  });

  it.each(['Delete', 'Backspace'])('%s does nothing on a button, a link or a toolbar', key => {
    for (const target of [new Part('button', toolbar), toolbar, new Part('button', area), new Part('a', canvas), new Part('button', symbol('group'))]) {
      expect(press(target, key)).toBe(0);
    }
  });

  it('does nothing in a field or outside the area of the canvas', () => {
    expect(press(new Part('input', area))).toBe(0);
    expect(press(new Part('li', body))).toBe(0);
  });
});
