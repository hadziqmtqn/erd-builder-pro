import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';

// Renders the form once without a DOM runtime, with SQL already typed in, and takes the handler of its Import button.
const form = vi.hoisted(() => ({ onImport: () => {} }));
vi.mock('react', async original => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: (initial: unknown) => react.useState(initial === '' ? 'CREATE TABLE users (id INT PRIMARY KEY);' : initial) };
});
vi.mock('@/components/ui/button', () => ({ Button: ({ onClick }: { onClick: () => void }) => { form.onImport = onClick; return null; } }));
vi.mock('@uiw/react-codemirror', () => ({ default: () => null }));
vi.mock('@/providers/WorkspaceProvider', () => ({ useWorkspace: () => ({ resolvedTheme: 'light' }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { SQLImportForm } from './SQLImportForm';

afterEach(() => vi.useRealTimers());

it('BUG-181 leaves the "Saving" state on after an import, because a newer edit may be waiting by then', async () => {
  vi.useFakeTimers();
  const props = {
    nodes: [], edges: [], activeDiagramId: 'erd', viewportRef: { current: {} }, lastLoadedDiagramIdRef: { current: null },
    setNodes: vi.fn(), setEdges: vi.fn(), takeSnapshot: vi.fn(), saveDiagram: vi.fn(async () => {}),
    triggerDebouncedSync: vi.fn(), broadcastMessage: vi.fn(), setIsLocalSaving: vi.fn(),
  };
  renderToStaticMarkup(createElement(SQLImportForm, props));
  form.onImport();
  await vi.advanceTimersByTimeAsync(200);
  expect(props.saveDiagram).toHaveBeenCalledOnce();
  expect(props.triggerDebouncedSync).toHaveBeenCalledOnce();
  expect(props.setIsLocalSaving.mock.calls).toEqual([[true]]);
});
