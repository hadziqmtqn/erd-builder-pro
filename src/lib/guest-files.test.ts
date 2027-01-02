import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ files: [] as any[] }));
vi.mock('./localPersistence', () => ({
  localPersistence: {
    getResource: async (id: unknown) => store.files.find(file => file.id === id) ?? null,
    getAllResources: async (type: string) => store.files.filter(file => file.type === type),
  },
}));

import { countGuestFiles, findGuestFile, listGuestFiles, listGuestProjectFiles, loadGuestDashboard, searchGuestFiles } from './guest-files';

const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}T00:00:00.000Z`;

beforeEach(() => {
  store.files = [
    { type: 'project', id: 'p1', uid: 'p1-uid', name: 'Shop' },
    { type: 'project', id: 'p2', uid: 'p2-uid', name: 'Old shop', is_deleted: true },
    { type: 'erd', id: 'e1', uid: 'e1-uid', name: 'Shop schema', project_id: 'p1', entities: ['large'], updated_at: day(3) },
    { type: 'notes', id: 'n1', uid: 'n1', title: 'Shop notes', project_id: 'p1', content: 'large', updated_at: day(5) },
    { type: 'notes', id: 'n2', uid: 'n2', title: 'Shop draft', is_deleted: true, updated_at: day(9) },
    { type: 'flowchart', id: 'f1', uid: 'f1-uid', title: 'Checkout', updated_at: day(4) },
    // A guest drawing has no uid, and a file that was never edited has no updated_at.
    { type: 'drawings', id: 'd1', title: 'Shop sketch', project_id: 'p2', created_at: day(1) },
  ];
});

describe('findGuestFile (ERD-012.1)', () => {
  it.each([
    ['its storage id', 'f1'],
    ['the uid that links carry', 'f1-uid'],
  ])('finds a file by %s', async (_case, id) => {
    expect(await findGuestFile('flowchart', id)).toMatchObject({ title: 'Checkout' });
  });

  it('answers null for an unknown file and for the uid of another type', async () => {
    expect(await findGuestFile('flowchart', 'missing')).toBeNull();
    expect(await findGuestFile('notes', 'f1-uid')).toBeNull();
  });
});

describe('loadGuestDashboard (ERD-012.1)', () => {
  it('lists the files outside the Trash, latest change first, with the keys the Dashboard uses', async () => {
    const { recent } = await loadGuestDashboard();
    expect(recent.map(file => [file.type, file.group, file.name, file.workspace?.name ?? null])).toEqual([
      ['notes', 'notes', 'Shop notes', 'Shop'],
      ['flowcharts', 'flowcharts', 'Checkout', null],
      ['diagrams', 'diagrams', 'Shop schema', 'Shop'],
      ['drawings', 'drawings', 'Shop sketch', null], // its Project is in the Trash
    ]);
    expect(recent[0]).not.toHaveProperty('content');
  });

  it('keeps the ten latest files', async () => {
    store.files = Array.from({ length: 12 }, (_, i) => ({ type: 'notes', id: `n${i}`, title: `Note ${i}`, updated_at: day(i + 1) }));
    const { recent } = await loadGuestDashboard();
    expect(recent).toHaveLength(10);
    expect(recent[0].name).toBe('Note 11');
  });

  it('counts the files of each Project', async () => {
    expect((await loadGuestDashboard()).summaries).toEqual({ p1: { notes: 1, diagrams: 1, drawings: 0, flowcharts: 0 } });
  });
});

describe('searchGuestFiles (ERD-012.1)', () => {
  it('returns matching Projects first, then files, without the Trash', async () => {
    expect((await searchGuestFiles(' SHOP ')).map(item => [item.type, item.name])).toEqual([
      ['workspace', 'Shop'], ['notes', 'Shop notes'], ['erd', 'Shop schema'], ['drawings', 'Shop sketch'],
    ]);
  });

  it('returns nothing for an empty query', async () => {
    expect(await searchGuestFiles('  ')).toEqual([]);
  });
});

describe('listGuestProjectFiles (ERD-012.1)', () => {
  it.each([['p1', ['n1']], ['none', ['n3']], [null, ['n3']]])('lists the notes of Project %s', async (projectId, expected) => {
    store.files.push({ type: 'notes', id: 'n3', uid: 'n3', title: 'Loose', project_id: null });
    expect((await listGuestProjectFiles('notes', projectId)).map(file => file.id)).toEqual(expected);
  });
});

describe('the files of a Guest in the sidebar (ERD-014.5)', () => {
  it('counts the files of each Project with the latest change, without what is in the Trash', async () => {
    expect(await countGuestFiles()).toEqual({
      p1: { files: 2, updatedAt: day(5) },
      null: { files: 1, updatedAt: day(4) },
    });
  });

  it('gives the pinned files in the order of the pins, and leaves out what cannot be opened', async () => {
    const keys = ['flowchart:f1-uid', 'notes:n2', 'drawings:d1', 'notes:missing', 'erd:e1-uid'];
    expect((await listGuestFiles(keys)).map(file => file.name)).toEqual(['Checkout', 'Shop schema']);
  });
});
