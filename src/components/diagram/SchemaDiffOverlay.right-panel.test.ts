import { act, createElement as h, type CSSProperties, type ReactElement, type Ref } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RightChatSidebar } from '@/components/ai/RightChatSidebar';
import { SchemaDiffOverlay } from './SchemaDiffOverlay';

// Runs both components with the real React, but without a DOM: nothing below draws an element. The tests hand their
// refs an element with the size it has on screen, and read where the overlay puts itself in its pane.
const observers = new Set<{ callback: () => void; targets: Set<unknown> }>();
const windowListeners = new Set<() => void>();
const drawn = {} as { panel: ReactElement; overlay: ReactElement<{ style?: CSSProperties }> };
const noop = () => {};
const diff = { changes: [], nodes: [], edges: [], newCount: 1, modifiedCount: 0, deletedCount: 0 } as never;

function Panel({ open }: { open: boolean }) {
  drawn.panel = RightChatSidebar({ open, children: null });
  return null;
}
function Overlay() {
  drawn.overlay = SchemaDiffOverlay({ diff, approvedIds: [], showChecklist: true, onApprovedIdsChange: noop, onShowChecklistChange: noop, onReject: noop, onMerge: noop });
  return null;
}
function attach(element: ReactElement, node: unknown) {
  const ref = (element as unknown as { ref?: Ref<unknown> }).ref;
  if (typeof ref === 'function') ref(node);
  else if (ref) (ref as { current: unknown }).current = node;
}

let root: Root;
beforeEach(() => {
  observers.clear(); windowListeners.clear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class {
    entry: { callback: () => void; targets: Set<unknown> };
    constructor(callback: () => void) { this.entry = { callback, targets: new Set() }; observers.add(this.entry); }
    observe(target: unknown) { this.entry.targets.add(target); }
    disconnect() { observers.delete(this.entry); }
  });
  const document = { nodeType: 9, addEventListener: noop, removeEventListener: noop, activeElement: null };
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', {
    document, HTMLIFrameElement: class {},
    addEventListener: (type: string, listener: () => void) => { if (type === 'resize') windowListeners.add(listener); },
    removeEventListener: (type: string, listener: () => void) => { if (type === 'resize') windowListeners.delete(listener); },
  });
  root = createRoot({ nodeType: 1, tagName: 'DIV', addEventListener: noop, removeEventListener: noop, ownerDocument: document } as never);
});
afterEach(async () => {
  await act(async () => { if (drawn.panel) attach(drawn.panel, null); root.unmount(); });
  vi.unstubAllGlobals();
});

/** A pane from `left` to `right`, below the header of a window of 900 px high. */
const paneAt = (left: number, right: number) => {
  const pane = { left, right, top: 70, bottom: 890 };
  return { pane, element: { getBoundingClientRect: () => ({ ...pane, x: pane.left, y: pane.top, width: pane.right - pane.left, height: pane.bottom - pane.top }) } };
};
/** The panel in a window of this width. While it slides in, its rectangle on screen is still further to the right. */
const panelIn = (width: number) => {
  const panel = { left: width - 396, hidden: false };
  return {
    panel,
    element: {
      get offsetLeft() { return panel.hidden ? 0 : panel.left; }, get offsetWidth() { return panel.hidden ? 0 : 384; },
      get offsetTop() { return panel.hidden ? 0 : 76; }, get offsetHeight() { return panel.hidden ? 0 : 812; },
      getBoundingClientRect: () => ({ x: panel.left + 300, y: 76, left: panel.left + 300, right: panel.left + 684, top: 76, bottom: 888, width: 384, height: 812 }),
    },
  };
};
const resized = (target: unknown) => act(async () => [...observers].forEach(({ callback, targets }) => { if (targets.has(target)) callback(); }));

async function show(paneElement: unknown, panelElement?: unknown) {
  await act(async () => root.render([panelElement ? h(Panel, { key: 'panel', open: true }) : null, h(Overlay, { key: 'overlay' })]));
  await act(async () => {
    if (panelElement) attach(drawn.panel, panelElement);
    attach(drawn.overlay, { parentElement: paneElement, offsetParent: paneElement });
  });
}
/** The right edge of the area in which the overlay centres its bar and its list. */
const rightEdge = (pane: { right: number }) => pane.right - Number(drawn.overlay.props.style?.right ?? 0);

it.each([[1440, 256], [1440, 48], [1024, 256], [1024, 48]])('ends at the open panel in a window of %i px with the pane from %i px', async (width, left) => {
  const { pane, element } = paneAt(left, width - 8);
  const { panel, element: aside } = panelIn(width);
  await show(element, aside);
  expect(rightEdge(pane)).toBe(panel.left);
});

it('uses the whole pane without a panel, beside a pane the panel does not reach, and when nothing usable is left', async () => {
  const alone = paneAt(256, 1432);
  await show(alone.element);
  expect(rightEdge(alone.pane)).toBe(1432);

  const leftPane = paneAt(256, 840);
  await show(leftPane.element, panelIn(1440).element);
  expect(rightEdge(leftPane.pane)).toBe(840);

  const phone = paneAt(0, 390);
  await show(phone.element, { offsetLeft: 12, offsetWidth: 366, offsetTop: 76, offsetHeight: 700 });
  expect(rightEdge(phone.pane)).toBe(390);
});

it('follows a panel that closes and opens again, and a window that gets another width', async () => {
  const { pane, element } = paneAt(256, 1432);
  const { panel, element: aside } = panelIn(1440);
  await show(element, aside);
  panel.hidden = true; await resized(aside);
  expect(rightEdge(pane)).toBe(1432);
  panel.hidden = false; await resized(aside);
  expect(rightEdge(pane)).toBe(1044);
  Object.assign(pane, { right: 1272 }); panel.left = 884; await resized(element);
  expect(rightEdge(pane)).toBe(884);
  panel.left = 800; await act(async () => windowListeners.forEach(listener => listener()));
  expect(rightEdge(pane)).toBe(800);
});

it('finds a panel that is added while the preview is open, and forgets one that is removed', async () => {
  const { pane, element } = paneAt(256, 1432);
  await show(element);
  const { element: aside } = panelIn(1440);
  await act(async () => root.render([h(Panel, { key: 'panel', open: true }), h(Overlay, { key: 'overlay' })]));
  await act(async () => attach(drawn.panel, aside));
  expect(rightEdge(pane)).toBe(1044);
  await act(async () => attach(drawn.panel, null));
  expect(rightEdge(pane)).toBe(1432);
});
