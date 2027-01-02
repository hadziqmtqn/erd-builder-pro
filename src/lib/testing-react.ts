import { act, Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { vi } from 'vitest';

/** Every element in what a component returned. Tests read it, because there is no DOM to draw it in. */
export function elements(node: ReactNode): ReactElement<any>[] {
  const found: ReactElement<any>[] = [];
  Children.forEach(node, child => {
    if (isValidElement<{ children?: ReactNode }>(child)) found.push(child, ...elements(child.props.children));
  });
  return found;
}

export const text = (node: ReactNode): string => Children.toArray(node)
  .map(child => isValidElement<{ children?: ReactNode }>(child) ? text(child.props.children) : String(child)).join('');

export const step = (run: () => unknown) => act(async () => { await run(); });

/**
 * Runs `use`, a hook or a component without its JSX, in real React. `result.current` is what it returned last. Undo the
 * stubs of `window` and `document` with `vi.unstubAllGlobals()`.
 */
export async function run<T>(use: () => T, windowParts: object = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('document', new EventTarget());
  vi.stubGlobal('window', Object.assign(new EventTarget(), { HTMLIFrameElement: class {} }, windowParts));
  const result = { current: undefined as T };
  const Probe = () => { result.current = use(); return null; };
  const noElement = { nodeType: 1, tagName: 'DIV', addEventListener() {}, removeEventListener() {}, appendChild() {}, insertBefore() {}, removeChild() {}, ownerDocument: document };
  const root: Root = createRoot(noElement as unknown as HTMLElement);
  const render = () => step(() => root.render(createElement(Probe)));
  await render();
  return { result, render, unmount: () => step(() => root.unmount()) };
}
