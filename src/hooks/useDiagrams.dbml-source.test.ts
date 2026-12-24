import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({ slots: [] as any[], cursor: 0 }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useCallback: (fn: unknown) => fn,
  useEffect: () => {},
  useRef: (value: unknown) => ({ current: value }),
  useState: (initial: unknown) => {
    const slot = hooks.cursor++;
    if (!(slot in hooks.slots)) hooks.slots[slot] = initial;
    return [hooks.slots[slot], (next: any) => { hooks.slots[slot] = typeof next === 'function' ? next(hooks.slots[slot]) : next; }];
  },
}));
const store = vi.hoisted(() => ({ file: null as any }));
vi.mock('../lib/localPersistence', () => ({
  localPersistence: {
    getResource: async () => structuredClone(store.file),
    saveResource: async (file: any) => { store.file = structuredClone(file); },
    saveDraft: async () => {},
  },
}));
vi.mock('../lib/diagramVersioning', () => ({ getCachedDiagramVersion: async () => null }));
vi.mock('../lib/api', () => ({ apiFetch: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { dbmlToERD } from '../lib/dbml-converter';
import { loadDbmlCore } from '../lib/dbml-core';
import { useDiagrams } from './useDiagrams';

const render = () => { hooks.cursor = 0; return useDiagrams(true, 'erd', true); };

/** Opens an ERD with this saved DBML text, then saves its canvas the way autosave does. */
async function saveCanvas(savedText: string, canvas: ReturnType<typeof dbmlToERD>) {
  store.file = { type: 'erd', id: 'e1', uid: 'e1', name: 'Shop', dbml_source: savedText };
  render().setDiagrams([structuredClone(store.file)]);
  render().setActiveDiagramId('e1');
  await render().saveDiagram(canvas.nodes, canvas.edges, { x: 0, y: 0, zoom: 1 });
  return store.file;
}

const canvasDbml = [
  'Table users {', '  id BIGINT [pk, not null]', '  created_at TIMESTAMP [not null, default: `now()`]', '}', '',
  'Table orders {', '  id BIGINT [pk, not null]', '}',
].join('\n');

beforeEach(async () => {
  await loadDbmlCore();
  hooks.slots = [];
  vi.stubGlobal('sessionStorage', { getItem: () => null });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('Saved DBML text when the canvas is saved', () => {
  it.each([
    ['a function default without backticks, as older versions wrote it', 'Table users {\n  id BIGINT [pk, not null]\n  created_at TIMESTAMP [not null, default: now()]\n}'],
    ['the SQL an ERD was made from', 'CREATE TABLE users (id BIGINT PRIMARY KEY, created_at TIMESTAMP NOT NULL DEFAULT now());'],
  ])('is written again from the canvas when it cannot be read: %s', async (_reason, savedText) => {
    expect(() => dbmlToERD(savedText)).toThrow();

    const file = await saveCanvas(savedText, dbmlToERD(canvasDbml));

    expect(dbmlToERD(file.dbml_source).nodes.map(node => [node.data.name, node.data.columns.map(column => column.default_value)]))
      .toEqual([['users', [null, 'now()']], ['orders', [null]]]);
    expect(file.entities.map((entity: any) => entity.name)).toEqual(['users', 'orders']);
  });

  it('stays as the user wrote it while it describes the canvas', async () => {
    const savedText = `// Sales\n${canvasDbml}\n\nTableGroup sales {\n  users\n  orders\n}`;
    const canvas = dbmlToERD(savedText);
    canvas.nodes[0].position = { x: 900, y: 40 };

    expect((await saveCanvas(savedText, canvas)).dbml_source).toBe(savedText);
  });
});
