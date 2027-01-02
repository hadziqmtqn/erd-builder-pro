import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(), requestFilePane: vi.fn(), goToTable: vi.fn(), openPanes: [] as string[],
  workspace: { isERDItemLoading: false, setIsSettingsOpen: vi.fn(), setSettingsTab: vi.fn() },
  nodes: [] as any[], schema: undefined as any, access: { isGuest: false, isSso: false, isDesktopApp: false, isSuperAdmin: false },
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('@/contexts/ERDCanvasContext', () => ({ useSettledERDCanvas: () => ({ nodes: mocks.nodes, edges: [] }) }));
vi.mock('@/providers/WorkspaceContext', () => ({ useWorkspace: () => mocks.workspace }));
vi.mock('@/lib/file-panes', () => ({
  findFilePane: ({ type, uid }: { type: string; uid: string }) => mocks.openPanes.includes(`${type}:${uid}`) ? {} : null,
  requestFilePane: mocks.requestFilePane,
}));
vi.mock('@/lib/go-to-table', () => ({ goToTable: mocks.goToTable }));
vi.mock('./useDataViewerHelpers', () => ({ getSchemaCache: () => mocks.schema }));
vi.mock('./useSettingsAccess', () => ({ useSettingsAccess: () => mocks.access }));

import { run } from '@/lib/testing-react';
import type { FoundFile } from '@/lib/search-answer';
import { searchGroups } from '@/lib/search-groups';
import { useSearchSources, type FileInUse } from './useSearchSources';

const shop = { id: '4', name: 'Shop' };
const found = (uid: string, rest: Partial<FoundFile> = {}): FoundFile => ({ type: 'notes', uid, name: uid, project: shop, updatedAt: undefined, ...rest });
const erd: FileInUse = { type: 'erd', uid: 'e1', name: 'Shop schema', projectId: '4' };
const sources = async ({ files = [] as FoundFile[], inUse = null as FileInUse | null, width = 1440, newTypes = ['notes', 'erd'] as const, onCreate = vi.fn() } = {}) => {
  const page = await run(() => useSearchSources({ answer: { files, projects: [{ uid: 'p4', name: 'Shop', files: 1 }] }, isOpen: true, inUse, newIn: 'Shop', newTypes, onCreate }),
    { matchMedia: () => ({ matches: width >= 1024 }) });
  return page.result.current;
};
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(mocks, { openPanes: [], nodes: [], schema: undefined, access: { isGuest: false, isSso: false, isDesktopApp: false, isSuperAdmin: false } });
  mocks.workspace.isERDItemLoading = false;
});
afterEach(() => vi.unstubAllGlobals());

describe('useSearchSources (ERD-014.14)', () => {
  it.each([
    ['diagrams', { type: 'erd' as const }], ['notes', {}], ['flowcharts', { type: 'flowchart' as const }], ['drawings', { type: 'drawings' as const }], ['db-client', { type: 'db-client' as const }],
  ])('opens a file on /%s', async (route, rest) => {
    const { files } = await sources({ files: [found('f1', rest)] });
    files[0].open!();
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith(`/${route}/f1?pid=4`);
  });

  it('names a file without a Project, and opens it without one', async () => {
    const { files } = await sources({ files: [found('f1', { project: null })] });
    expect(files[0].detail).toBe('Unassigned');
    files[0].open!();
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith('/notes/f1');
  });

  it('says which files are open now: the one in use stays, the other pane gets the focus', async () => {
    mocks.openPanes = ['notes:n1'];
    const { files } = await sources({ files: [found('e1', { type: 'erd', updatedAt: '2026-12-01' }), found('n1')], inUse: erd });
    expect(files.map(({ detail, time, isOpen }) => [detail, time, isOpen])).toEqual([['Open now', undefined, true], ['Open now', undefined, true]]);
    // Search only closes, so the focus goes back to the file.
    expect(files[0].open).toBeUndefined();
    files[1].open!();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.requestFilePane).toHaveBeenCalledExactlyOnceWith({ type: 'notes', uid: 'n1', title: 'n1', projectId: '4' });
  });

  it('opens a file beside the one in use', async () => {
    const { files } = await sources({ files: [found('n1')], inUse: erd });
    files[0].openBeside!();
    expect(mocks.requestFilePane).toHaveBeenCalledExactlyOnceWith({ type: 'notes', uid: 'n1', title: 'n1', projectId: '4' });
  });

  it.each([
    ['no file is open', { files: [found('n1')] }],
    ['the file is from another Project', { files: [found('n1', { project: { id: '5', name: 'Other' } })], inUse: erd }],
    ['one of them is a DB Client', { files: [found('d1', { type: 'db-client' })], inUse: erd }],
    ['the file in use is a DB Client', { files: [found('n1')], inUse: { ...erd, type: 'db-client' as const } }],
    ['the file is open already', { files: [found('e1', { type: 'erd' })], inUse: erd }],
    ['the window is too narrow', { files: [found('n1')], inUse: erd, width: 1000 }],
  ])('has no split view when %s', async (_when, options) => {
    expect((await sources(options)).files[0].openBeside).toBeUndefined();
  });

  it('lists the tables of the ERD in use and goes to one of them', async () => {
    mocks.nodes = [{ id: 't1', data: { name: 'orders', columns: [1, 2] } }, { id: 't2', data: { name: 'users', columns: [1] } }];
    const { tables, tablesTitle } = await sources({ inUse: erd });
    expect([tablesTitle, ...tables.map(({ name, detail }) => `${name}: ${detail}`)]).toEqual(['Tables in Shop schema', 'orders: 2 columns', 'users: 1 column']);
    tables[1].open!();
    expect(mocks.goToTable).toHaveBeenCalledExactlyOnceWith({ file: 'erd:e1', table: 't2' });
  });

  it('has no tables while the ERD loads, for another type of file, or without a file', async () => {
    mocks.nodes = [{ id: 't1', data: { name: 'orders', columns: [] } }];
    expect((await sources()).tables).toEqual([]);
    expect((await sources({ inUse: { ...erd, type: 'notes' } })).tables).toEqual([]);
    mocks.workspace.isERDItemLoading = true;
    expect((await sources({ inUse: erd })).tables).toEqual([]);
  });

  it('lists the tables of a DB Client by their names', async () => {
    mocks.schema = { schema: [{ table_name: 'orders', columns: [1] }] };
    const { tables } = await sources({ inUse: { ...erd, type: 'db-client', databaseId: 9 } });
    tables[0].open!();
    expect(mocks.goToTable).toHaveBeenCalledExactlyOnceWith({ file: 'db-client:e1', table: 'orders' });
  });

  it('opens a page of Settings, and has the pages of the instance only for its SuperAdmin', async () => {
    const names = async () => (await sources()).settings.map(({ name }) => name);
    expect(await names()).not.toEqual(expect.arrayContaining(['Users']));
    mocks.access = { ...mocks.access, isSuperAdmin: true };
    expect(await names()).toEqual(expect.arrayContaining(['AI Configuration', 'Database Backup', 'Team', 'Users']));
    mocks.access = { ...mocks.access, isDesktopApp: true };
    expect(await names()).not.toEqual(expect.arrayContaining(['Users']));
    (await sources()).settings.find(({ name }) => name === 'Keymap')!.open!();
    expect(mocks.workspace.setSettingsTab).toHaveBeenCalledExactlyOnceWith('keymap');
    expect(mocks.workspace.setIsSettingsOpen).toHaveBeenCalledExactlyOnceWith(true);
  });

  it.each([['a user', {}], ['a Guest', { isGuest: true }], ['a Cloud user', { isSso: true }]])('opens the Appearance panel for %s, not a page of Settings (ERD-014.17)', async (_who, access) => {
    mocks.access = { ...mocks.access, ...access };
    const rows = (await sources()).settings.filter(({ name }) => name === 'Appearance');
    expect(rows).toHaveLength(1);
    const opened = vi.fn();
    window.addEventListener('workspace:open-appearance', opened);
    rows[0].open!();
    expect(opened).toHaveBeenCalledOnce();
    expect(mocks.workspace.setIsSettingsOpen).not.toHaveBeenCalled();
  });

  it.each(['appearance', 'theme', 'dark', 'font', 'accent'])('finds the Appearance panel with "%s"', async query => {
    const all = await sources();
    expect(searchGroups(query, 'all', all).find(({ title }) => title === 'Settings')?.items[0].name).toBe('Appearance');
  });

  it('creates the types that are possible, in the order of the New file menu', async () => {
    const onCreate = vi.fn();
    const { create } = await sources({ onCreate });
    expect(create.map(({ name, detail }) => [name, detail])).toEqual([['New ERD', 'In Shop'], ['New note', 'In Shop']]);
    create[1].open!();
    expect(onCreate).toHaveBeenCalledExactlyOnceWith('notes', 'Untitled note');
  });
});
