import { beforeEach, describe, expect, it, vi } from 'vitest';

// Same hook harness as useERDSession.viewport.test.ts: run the hook without a DOM runtime.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0 }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useRef: (current: unknown) => {
    const index = hooks.cursor++;
    return hooks.slots[index] ??= { current };
  },
  useCallback: (callback: unknown) => callback,
  useEffect: () => {},
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.slots[index], vi.fn()];
  },
}));
vi.mock('@xyflow/react', async original => ({
  ...await original<typeof import('@xyflow/react')>(),
  useNodesState: () => [[], vi.fn(), vi.fn()],
  useEdgesState: () => [[], vi.fn(), vi.fn()],
  useReactFlow: () => ({ setViewport: vi.fn(), getNodes: () => [], getEdges: () => [] }),
}));
vi.mock('@/contexts/FileSessionContext', () => ({ useEditorActive: () => () => true }));
vi.mock('../lib/localPersistence', () => ({ localPersistence: {
  getDraft: async () => null,
  getResource: async () => ({ id: 9, uid: 'erd-2', name: 'Read only', entities: [], relationships: [] }),
  getAllResources: async () => [],
} }));

import { useERDSession } from './useERDSession';

function session() {
  hooks.cursor = 0;
  return useERDSession(false, true, true, () => {});
}

beforeEach(() => {
  hooks.slots = [];
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
});

describe('BUG-128 opening another diagram', () => {
  it('clears the relationship selected in the previous diagram', async () => {
    const erd = session();
    await erd.handleDiagramSelect('erd-2', vi.fn());
    expect(erd.setSelectedEdgeId).toHaveBeenCalledWith(null);
  });

  it('keeps the selection when the open diagram is refreshed in the background', async () => {
    const erd = session();
    await erd.handleDiagramSelect('erd-2', vi.fn(), { silent: true });
    expect(erd.setSelectedEdgeId).not.toHaveBeenCalled();
  });
});
