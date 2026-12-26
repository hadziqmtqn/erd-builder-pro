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
const reader = vi.hoisted(() => ({ isBroken: false }));
vi.mock('../lib/dbml-text-units', async original => {
  const units = await original<typeof import('../lib/dbml-text-units')>();
  return {
    ...units,
    matchDBMLNames: (...args: Parameters<typeof units.matchDBMLNames>) => {
      if (reader.isBroken) throw new Error('Cannot read this text');
      return units.matchDBMLNames(...args);
    },
  };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { dbmlToERD } from '../lib/dbml-converter';
import { loadDbmlCore } from '../lib/dbml-core';
import { erdCanvasFromDiagram } from '../lib/erd-canvas-data';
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

/** The saved ERD as the server returns it: empty fields as null, no enum name, and its tables in any order. */
function loadedFromServer(file: any) {
  return erdCanvasFromDiagram({
    entities: [...file.entities].reverse().map((entity: any) => ({
      ...entity,
      comment: entity.comment || null,
      columns: entity.columns.map(({ enum_name: _enumName, ...column }: any) => ({
        ...column,
        comment: column.comment || null,
        default_value: column.default_value ?? null,
        max_length: column.max_length ?? null,
        numeric_precision: column.numeric_precision ?? null,
        numeric_scale: column.numeric_scale ?? null,
      })),
    })),
    relationships: file.relationships.map((relation: any) => ({
      ...relation,
      on_delete: relation.on_delete ?? null,
      on_update: relation.on_update ?? null,
      constraint_name: relation.constraint_name ?? null,
    })),
  });
}

const handWritten = `// Sales schema, written by hand
Enum orders_status {
  open // not paid yet
  paid
}

Table users as U [headercolor: #3498db] {
  id int [pk, increment]
  email varchar(120) [unique, note: 'login']
}

// One row per checkout
Table orders {
  id int [pk]
  user_id int [ref: > U.id] // the buyer
  status orders_status
  created_at timestamp [not null, default: \`now()\`]
}

Table order_tags {
  order_id int [pk]
  tag varchar(20) [pk]
}

Ref order_tag: order_tags.order_id > orders.id [delete: cascade]

TableGroup sales {
  U
  orders
}
`;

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

  it('stays as the user wrote it when a table is moved after the ERD was loaded again', async () => {
    const canvas = loadedFromServer(await saveCanvas(handWritten, dbmlToERD(handWritten)));
    canvas.nodes[0].position = { x: 900, y: 40 };

    expect((await saveCanvas(handWritten, canvas)).dbml_source).toBe(handWritten);
  });

  it('keeps comments and TableGroup blocks when the canvas changes', async () => {
    const canvas = loadedFromServer(await saveCanvas(handWritten, dbmlToERD(handWritten)));
    const users = canvas.nodes.find(node => node.data.name === 'users')!;
    users.data.columns.push({ id: 'new', name: 'phone', type: 'VARCHAR', is_pk: false, is_nullable: true } as any);

    expect((await saveCanvas(handWritten, canvas)).dbml_source).toBe(handWritten.replace(
      "[unique, note: 'login']\n",
      "[unique, note: 'login']\n  phone VARCHAR\n",
    ));
  });

  it('keeps comments when the braces are on lines of their own', async () => {
    const text = handWritten.replace(/ \{\n/g, '\n{\n');
    const canvas = loadedFromServer(await saveCanvas(text, dbmlToERD(text)));
    const users = canvas.nodes.find(node => node.data.name === 'users')!;
    users.data.columns.push({ id: 'new', name: 'phone', type: 'VARCHAR', is_pk: false, is_nullable: true } as any);

    expect((await saveCanvas(text, canvas)).dbml_source).toBe(text.replace("note: 'login']\n", "note: 'login']\n  phone VARCHAR\n"));
  });

  it('is generated when it cannot be updated, so the canvas is saved anyway', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const canvas = loadedFromServer(await saveCanvas(handWritten, dbmlToERD(handWritten)));
    canvas.nodes.find(node => node.data.name === 'users')!.data.columns
      .push({ id: 'new', name: 'phone', type: 'VARCHAR', is_pk: false, is_nullable: true } as any);

    reader.isBroken = true;
    const file = await saveCanvas(handWritten, canvas);
    reader.isBroken = false;

    const columnsOf = (columns: any[]) => columns.map(column => column.name);
    expect(columnsOf(file.entities.find((entity: any) => entity.name === 'users').columns)).toEqual(['id', 'email', 'phone']);
    expect(columnsOf(dbmlToERD(file.dbml_source).nodes.find(node => node.data.name === 'users')!.data.columns)).toEqual(['id', 'email', 'phone']);
    expect(file.dbml_source).not.toContain('//');
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it('has its comments again when Undo brings the last table back', async () => {
    const text = 'Table users {\n  id int [pk] // never reused\n}\n';
    const { nodes, edges } = dbmlToERD(text);
    const viewport = { x: 0, y: 0, zoom: 1 };
    await saveCanvas(text, { nodes, edges } as ReturnType<typeof dbmlToERD>);
    const { saveDiagram } = render();

    await saveDiagram([], [], viewport);
    expect(store.file.dbml_source).toBe('');
    await saveDiagram([], [], { ...viewport, x: 80 });
    const other = dbmlToERD('Table orders {\n  id int [pk]\n}');
    await saveDiagram(other.nodes, other.edges, viewport);
    expect(store.file.dbml_source).toBe('');
    await saveDiagram(nodes, edges, viewport);
    expect(store.file.dbml_source).toBe(text);
  });
});
