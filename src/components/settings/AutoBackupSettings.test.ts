import { act, Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const told = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: told } }));
const server = vi.hoisted(() => ({ sent: [] as object[], answer: (() => Response.json({})) as () => Response | Promise<Response> }));
vi.mock('@/lib/api', () => ({
  apiFetch: async (_path: string, init?: RequestInit) => {
    if (init?.method !== 'PUT') return Response.json({ enabled: true, interval: 3600, retention: 10 });
    server.sent.push(JSON.parse(String(init.body)));
    return server.answer();
  },
}));

import { AutoBackupSettings } from './AutoBackupSettings';

function elements(node: ReactNode): ReactElement<any>[] {
  const found: ReactElement<any>[] = [];
  Children.forEach(node, child => {
    if (isValidElement<{ children?: ReactNode }>(child)) found.push(child, ...elements(child.props.children));
  });
  return found;
}
const text = (node: ReactNode): string => Children.toArray(node)
  .map(child => isValidElement<{ children?: ReactNode }>(child) ? text(child.props.children) : String(child)).join('');

let drawn: ReactElement<any>[] = [];
/** The real panel in real React. Its elements are read, not drawn, because there is no DOM here. */
function Panel() {
  drawn = elements(AutoBackupSettings());
  return null;
}

const toggle = () => drawn.find(({ props }) => props.onCheckedChange)!.props;
const [INTERVAL, KEEP] = [0, 1];
const select = (which: number) => drawn.filter(({ props }) => props.onValueChange)[which].props;
/** The toggle, and Interval and Keep, which are there only while it is on. */
const shown = () => [toggle().checked, ...drawn.filter(({ props }) => props.onValueChange).map(({ props }) => props.value)];
const STORED = [true, '60', '10'];
const CHANGES: Record<string, { make: () => void; sent: object; shows: unknown[] }> = {
  'Auto Backup': { make: () => toggle().onCheckedChange(false), sent: { enabled: false }, shows: [false] },
  Interval: { make: () => select(INTERVAL).onValueChange('360'), sent: { interval: 360 }, shows: [true, '360', '10'] },
  Keep: { make: () => select(KEEP).onValueChange('50'), sent: { retention: 50 }, shows: [true, '60', '50'] },
};
const FAILURES: Record<string, { answer: () => Response; message: string }> = {
  'the server refuses it': { answer: () => Response.json({ error: 'Failed to save auto-backup settings' }, { status: 500 }), message: 'Failed to save auto-backup settings' },
  'a proxy answers for the server': { answer: () => new Response('Bad Gateway', { status: 502 }), message: 'Failed to save' },
  'the network fails': { answer: () => { throw new TypeError('Failed to fetch'); }, message: 'Failed to save settings' },
};

let root: Root;
const step = (run: () => unknown) => act(async () => { await run(); });

beforeEach(async () => {
  Object.assign(server, { sent: [], answer: () => Response.json({ success: true }) });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('document', new EventTarget());
  vi.stubGlobal('window', Object.assign(new EventTarget(), { HTMLIFrameElement: class {} }));
  const noElement = { nodeType: 1, tagName: 'DIV', addEventListener() {}, removeEventListener() {}, ownerDocument: document };
  root = createRoot(noElement as unknown as HTMLElement);
  await step(() => root.render(createElement(Panel)));
});
afterEach(async () => {
  await step(() => root.unmount());
  vi.unstubAllGlobals();
  told.mockClear();
});

describe('DATA-010 Auto Backup settings', () => {
  const failed = Object.keys(CHANGES).flatMap(change => Object.keys(FAILURES).map(failure => [change, failure]));
  it.each(failed)('goes back to the stored %s and says why when %s', async (change, failure) => {
    server.answer = FAILURES[failure].answer;
    await step(CHANGES[change].make);
    expect(server.sent).toEqual([CHANGES[change].sent]);
    expect(shown()).toEqual(STORED);
    expect(told.mock.calls).toEqual([[FAILURES[failure].message]]);
  });

  it.each(Object.keys(CHANGES))('shows a new %s at once, and keeps it when the server stores it', async change => {
    let store = (_answer: Response) => {};
    server.answer = () => new Promise(resolve => { store = resolve; });
    await step(CHANGES[change].make);
    expect(shown()).toEqual(CHANGES[change].shows);
    expect(toggle().disabled).toBe(true);
    await step(() => store(Response.json({ success: true })));
    expect(shown()).toEqual(CHANGES[change].shows);
    expect(toggle().disabled).toBe(false);
    expect(told).not.toHaveBeenCalled();
  });

  it('goes back to the last stored value, not to the one from when the panel opened', async () => {
    await step(CHANGES.Interval.make);
    server.answer = FAILURES['the server refuses it'].answer;
    await step(() => select(INTERVAL).onValueChange('15'));
    await step(CHANGES.Keep.make);
    expect(shown()).toEqual(CHANGES.Interval.shows);
  });

  it('names the toggle "Auto Backup" for a screen reader', () => {
    const { id } = toggle();
    expect(id).toBeTruthy();
    expect(text(drawn.find(({ type, props }) => type === 'label' && props.htmlFor === id))).toBe('Auto Backup');
  });
});
