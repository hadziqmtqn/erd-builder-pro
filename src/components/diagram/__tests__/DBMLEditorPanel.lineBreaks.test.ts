import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { erdToDBML } from '@/lib/dbml-converter';

const mock = vi.hoisted(() => ({ cursor: 0, refs: [] as any[], effects: [] as any[] }));
vi.mock('react', async importOriginal => ({
  ...await importOriginal<any>(),
  memo: (component: any) => component,
  useState: (initial: any) => [initial, vi.fn()],
  useRef: (initial: any) => mock.refs[mock.cursor++] ??= { current: initial },
  useMemo: (create: any) => create(),
  useCallback: (callback: any) => callback,
  useEffect: (effect: any) => { mock.effects.push(effect); },
}));
vi.mock('@uiw/react-codemirror', () => ({ default: 'codemirror' }));
vi.mock('@/providers/WorkspaceContext', () => ({ useWorkspace: () => ({ resolvedTheme: 'light' }) }));
vi.mock('../DBMLReferenceDialog', () => ({ DBMLReferenceDialog: 'dialog' }));

import { DBMLEditorPanel } from '../DBMLEditorPanel';

beforeEach(() => { vi.useFakeTimers(); mock.cursor = 0; mock.refs = []; mock.effects = []; });
afterEach(() => { vi.useRealTimers(); });

const canvas = (comment: string, ...columns: string[]) => [{
  id: 'products',
  data: {
    name: 'products',
    columns: [{ id: 'id', name: 'id', type: 'BIGINT', comment }, ...columns.map(name => ({ id: name, name, type: 'TEXT' }))],
  },
}] as any;

/** The text the drawer shows after the canvas changed from `before` to `after`. */
function textAfterCanvasChange(before: any, after: any, extraText = '') {
  const onChange = vi.fn();
  const render = (nodes: any) => {
    mock.cursor = 0;
    mock.effects = [];
    (DBMLEditorPanel as any)({ value: erdToDBML(before, []) + extraText, onChange, onApply: vi.fn(), nodes, edges: [] });
    mock.effects.forEach(effect => effect());
    vi.runAllTimers();
  };
  render(before);
  expect(onChange).not.toHaveBeenCalled();
  render(after);
  return onChange.mock.calls.at(-1)?.[0];
}

it.each([
  'Price in cents\nNote that tax is excluded',
  'Price in cents\n\n\nTax is excluded',
])('writes the comment %j as it is when the canvas changes', comment => {
  const after = canvas(comment, 'name');

  expect(textAfterCanvasChange(canvas(comment), after)).toBe(erdToDBML(after, []));
});

it('keeps a Note block below a comment that has a line starting with Ref:', () => {
  const after = canvas('Price in cents\nRef: JIRA-123', 'name');
  const text = textAfterCanvasChange(canvas('Price in cents\nRef: JIRA-123'), after, "\n\nNote about {\n  'Prices'\n}");

  expect(text).toBe(`${erdToDBML(after, []).trimEnd()}\n\nNote about {\n  'Prices'\n}\n`);
});
