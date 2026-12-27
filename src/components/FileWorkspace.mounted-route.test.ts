import { createElement as h, type ReactElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';

vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useRef: (current: unknown) => ({ current }),
  useMemo: (make: () => unknown) => make(),
  useCallback: (callback: unknown) => callback,
  useEffect: () => {},
  useLayoutEffect: () => {},
}));
const route = vi.hoisted(() => ({ pathname: '' }));
vi.mock('react-router-dom', async original => ({
  ...await original<typeof import('react-router-dom')>(),
  useLocation: () => ({ pathname: route.pathname, search: '' }),
  useNavigate: () => () => {},
}));
vi.mock('./NativeFileSession', () => ({ NativeFileSession: () => null }));

import { FileWorkspace } from './FileWorkspace';

const editorRoute = h('main');
/** The elements around the route. React keeps the route mounted only as long as they stay the same. */
function elementsAround(node: ReactNode): string[] | null {
  if (node === editorRoute) return [];
  if (Array.isArray(node)) {
    for (const [index, child] of node.entries()) {
      const inside = elementsAround(child);
      if (inside) return [String(index), ...inside];
    }
    return null;
  }
  const element = node as ReactElement<{ children?: ReactNode }> | null;
  const inside = element?.props ? elementsAround(element.props.children) : null;
  return inside && [typeof element!.type === 'string' ? element!.type : 'component', ...inside];
}

it.each([
  ['/notes/f1', 'activeNote'], ['/diagrams/f1', 'activeDiagram'], ['/flowcharts/f1', 'activeFlowchart'], ['/drawings/f1', 'activeDrawing'],
])('keeps the route %s mounted when its file opens, or closes because it cannot be loaded', (pathname, active) => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: true }), location: { pathname, search: '' } });
  route.pathname = pathname;
  const show = (file: object | null) => elementsAround(FileWorkspace({
    children: editorRoute, root: { user: { id: 'u1' }, teamScopeVersion: 0, [active]: file }, teamState: { activeTeamId: null, teams: [] }, onFocusedSession: () => {},
  } as any));
  const open = show({ id: 1, uid: 'f1', title: 'File', project_id: 3 });
  expect(open).not.toBeNull();
  expect(show(null)).toEqual(open);
  vi.unstubAllGlobals();
});
