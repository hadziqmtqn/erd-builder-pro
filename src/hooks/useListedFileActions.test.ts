import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListedFile } from '@/lib/listed-file';

const mock = vi.hoisted(() => ({ workspace: {} as any, path: '/diagrams/open', isPhone: false, pins: [] as any, requestPane: vi.fn(), info: vi.fn(), pane: null as any, moveToTrash: vi.fn() }));
vi.mock('@/providers/WorkspaceContext', () => ({ useWorkspace: () => mock.workspace }));
vi.mock('@/lib/pinned-files', () => ({ usePinnedFiles: () => mock.pins, setPinned: vi.fn() }));
vi.mock('@/lib/file-panes', () => ({ requestFilePane: mock.requestPane, findFilePane: () => mock.pane }));
vi.mock('@/lib/notify', () => ({ notify: { info: mock.info } }));
vi.mock('./useMoveToTrash', () => ({ useMoveToTrash: () => mock.moveToTrash }));
vi.mock('./useFileActions', () => ({ projectPath: (project: any) => `/projects/${project ? project.uid ?? project.id : 'unassigned'}` }));
vi.mock('./use-mobile', () => ({ useIsMobile: () => mock.isPhone }));
vi.mock('react-router-dom', () => ({ useLocation: () => ({ pathname: mock.path }) }));

import { useListedFileActions } from './useListedFileActions';
import { useOpenBeside, useOpenFileKeys } from './useOpenBeside';

const file = (parts: Partial<ListedFile> = {}): ListedFile => ({ type: 'notes', uid: 'n-1', title: 'Needs', userId: 'ana', projectId: '1', projectName: 'Shop', ...parts });
const labels = (parts?: Partial<ListedFile>) => useListedFileActions(vi.fn())(file(parts)).map(action => action.label);

beforeEach(() => {
  vi.unstubAllGlobals();
  Object.assign(mock, { path: '/diagrams/open', isPhone: false, pins: [], pane: null });
  mock.moveToTrash.mockReset();
  mock.requestPane.mockReset();
  mock.info.mockReset();
  mock.workspace = { user: { id: 'ana' }, isGuest: false, isOnline: true, projects: [{ id: 1, user_id: 'ana' }], isReadOnlyFile: () => false, view: 'erd', activeDocument: { uid: 'open', project_id: 1 } };
});

describe('the menu of a file in a list (ERD-014.5)', () => {
  it('offers everything for an own file, and "Unpin" once it is pinned', () => {
    expect(labels()).toEqual(['Pin to sidebar', 'Rename or move', 'Copy Path', 'Move to Trash']);
    mock.pins = [file()];
    expect(labels()[0]).toBe('Unpin');
  });

  it('lets an editor rename the file of a teammate, but not move or delete it', () => {
    expect(labels({ userId: 'budi' })).toEqual(['Pin to sidebar', 'Rename', 'Copy Path']);
  });

  it('leaves a viewer with the pin and the path', () => {
    mock.workspace.isReadOnlyFile = () => true;
    expect(labels({ userId: 'budi' })).toEqual(['Pin to sidebar', 'Copy Path']);
  });

  it('follows the role a Manager gave the creator of the Project', () => {
    mock.workspace.projects = [{ id: 1, user_id: 'ana', access_role: 'viewer' }];
    expect(labels()).toEqual(['Pin to sidebar', 'Copy Path']);
  });

  it('closes the file that goes to the Trash while it is open, on the page or in a pane', () => {
    const trash = (parts?: Partial<ListedFile>) => { useListedFileActions(vi.fn())(file(parts)).at(-1)!.onSelect!(); return mock.moveToTrash.mock.calls.at(-1)![1]; };
    expect(trash()).toBeUndefined();
    mock.workspace.projects = [{ id: 1, uid: 'p-1', user_id: 'ana' }];
    expect(trash({ type: 'erd', uid: 'open' })).toEqual({ file: { type: 'erd', uid: 'open', title: 'Needs', projectId: '1' }, next: '/projects/p-1' });
    mock.pane = {};
    expect(trash({ projectId: null })).toMatchObject({ file: { uid: 'n-1', projectId: '' }, next: '/projects/unassigned' });
  });

  it('has no pin where files cannot be pinned', () => {
    mock.pins = null;
    expect(labels()).not.toContain('Pin to sidebar');
  });
});

describe('"Open in split view" of a pinned file (ERD-014.5)', () => {
  const beside = (parts?: Partial<ListedFile>) => useOpenBeside(useOpenFileKeys())(file(parts));

  it('opens a file of the open Project beside the file in use', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    beside()!.onSelect!();
    expect(mock.requestPane).toHaveBeenCalledWith({ type: 'notes', uid: 'n-1', title: 'Needs', projectId: '1' });
  });

  it('says why it cannot in a narrow window', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    beside()!.onSelect!();
    expect(mock.info).toHaveBeenCalledWith('Split view needs a wider window, at least 1024 pixels');
    expect(mock.requestPane).not.toHaveBeenCalled();
  });

  it.each([
    ['a file of another Project', () => beside({ projectId: '2' })],
    ['a file without a Project', () => beside({ projectId: null })],
    ['the open file', () => beside({ type: 'erd', uid: 'open' })],
    ['a DB Client', () => beside({ type: 'db-client' })],
    ['any file on a page without one', () => { mock.path = '/projects/p-1'; return beside(); }],
    ['any file on a phone', () => { mock.isPhone = true; return beside(); }],
  ])('is not there for %s', (_case, action) => { expect(action()).toBeNull(); });

  it('knows the open file in split view by the file in use, and a DB Client by the address', () => {
    mock.workspace.activeDocument = { uid: 'n-9', project_id: 1 };
    mock.workspace.view = 'notes';
    expect(useOpenFileKeys()).toEqual(['notes:n-9']);
    mock.path = '/db-client/c%201';
    expect(useOpenFileKeys()).toEqual(['db-client:c 1']);
  });
});
