import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  getAllResources: vi.fn(),
}));

vi.mock('@/lib/api', () => ({ apiFetch: mocks.apiFetch }));
vi.mock('../localPersistence', () => ({ localPersistence: { getAllResources: mocks.getAllResources } }));

import {
  inMemoryCompanionFiles, loadGuestCompanionFiles, loadSignedInCompanionFiles, mergeCompanionFiles,
} from '../companion-files';

// What `GET /api/projects/:id/files` returns: Trash and production-database ERDs are already left out on the server.
const projectFiles = [
  { type: 'notes', uid: 'n1', title: 'Spec' },
  { type: 'erd', uid: 'e1', title: 'Orders' },
  { type: 'erd', uid: 'e2', title: 'Billing' },
  { type: 'flowchart', uid: 'f1', title: 'Checkout' },
  { type: 'drawings', uid: 'd1', title: 'Sketch' },
  { type: 'db-client', uid: 'c1', title: 'Local DB' },
];

// A fresh project id per test, because loaded lists are cached per user and Project for 30 seconds.
let nextProject = 100;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.apiFetch.mockImplementation(async () => Response.json({ data: projectFiles }));
});

describe('BUG-160 Open preview picker after a note is opened directly or reloaded', () => {
  it('lists the Project ERDs, Flowcharts and Drawings for a signed-in user although nothing is in memory', async () => {
    const project = nextProject++;
    const lists = await Promise.all((['erd', 'flowchart', 'drawing'] as const).map(async type =>
      mergeCompanionFiles(await loadSignedInCompanionFiles(type, project, 'user-1'), inMemoryCompanionFiles(type, project, []))));
    expect(lists).toEqual([
      [{ uid: 'e1', title: 'Orders' }, { uid: 'e2', title: 'Billing' }],
      [{ uid: 'f1', title: 'Checkout' }],
      [{ uid: 'd1', title: 'Sketch' }],
    ]);
    // The three types share one request per Project, the same one the file tabs use.
    expect(mocks.apiFetch).toHaveBeenCalledTimes(1);
    expect(mocks.apiFetch).toHaveBeenCalledWith(`/api/projects/${project}/files`);
  });

  it('lists a guest Project files from IndexedDB, leaving out the Trash, other Projects and production-database ERDs', async () => {
    mocks.getAllResources.mockResolvedValue([
      { id: 1, uid: 'g1', name: 'Orders', project_id: 7 },
      { id: 2, uid: 'g2', name: 'Old', project_id: 7, is_deleted: true },
      { id: 3, uid: 'g3', name: 'Elsewhere', project_id: 8 },
      { id: 4, uid: 'g4', name: 'Live DB', project_id: 7, source_type: 'production_db' },
    ]);
    expect(await loadGuestCompanionFiles('erd', 7)).toEqual([{ uid: 'g1', title: 'Orders' }]);
    expect(mocks.getAllResources).toHaveBeenCalledWith('erd');
    mocks.getAllResources.mockResolvedValue([{ id: 5, uid: 'g5', title: 'Sketch', project_id: 7 }]);
    expect(await loadGuestCompanionFiles('drawing', 7)).toEqual([{ uid: 'g5', title: 'Sketch' }]);
    expect(mocks.getAllResources).toHaveBeenLastCalledWith('drawings');
  });

  it('keeps files created in this session and their new titles, without duplicates', () => {
    const loaded = [{ uid: 'e1', title: 'Orders' }, { uid: 'e2', title: 'Billing' }];
    const inMemory = inMemoryCompanionFiles('erd', 7, [
      { uid: 'e2', name: 'Invoices', project_id: 7 },
      { uid: 'e3', name: 'Created now', project_id: 7 },
    ]);
    expect(mergeCompanionFiles(loaded, inMemory)).toEqual([
      { uid: 'e1', title: 'Orders' }, { uid: 'e2', title: 'Invoices' }, { uid: 'e3', title: 'Created now' },
    ]);
  });

  it('never offers files in memory that are in the Trash, in another Project or production-database ERDs', () => {
    expect(inMemoryCompanionFiles('erd', 7, [
      { uid: 'a', name: 'Kept', projectId: 7 },
      { uid: 'b', name: 'Trashed', project_id: 7, is_deleted: true },
      { uid: 'c', name: 'Trashed too', project_id: 7, isDeleted: true },
      { uid: 'd', name: 'Other', project_id: 8 },
      { uid: 'e', name: 'Live DB', project_id: 7, sourceType: 'production_db' },
    ])).toEqual([{ uid: 'a', title: 'Kept' }]);
  });

  it('reports an empty Project as empty and a failed request as an error', async () => {
    mocks.apiFetch.mockImplementationOnce(async () => Response.json({ data: [{ type: 'notes', uid: 'n1', title: 'Spec' }] }));
    expect(await loadSignedInCompanionFiles('erd', nextProject++, 'user-1')).toEqual([]);
    mocks.apiFetch.mockImplementationOnce(async () => new Response('', { status: 500 }));
    await expect(loadSignedInCompanionFiles('erd', nextProject++, 'user-1')).rejects.toThrow();
  });

  it('does not ask the server for a note without a Project', async () => {
    expect(await loadSignedInCompanionFiles('erd', null, 'user-1')).toEqual([]);
    expect(mocks.apiFetch).not.toHaveBeenCalled();
  });
});
