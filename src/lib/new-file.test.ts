import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createFile, newFileProject } from './new-file';

const create = vi.fn();
const navigate = vi.fn();
const creators = { handleSidebarNoteCreate: create, handleSidebarDiagramCreate: vi.fn(), handleSidebarFlowchartCreate: vi.fn(), handleSidebarDrawingCreate: vi.fn() };
beforeEach(() => {
  vi.clearAllMocks();
  create.mockResolvedValue({ uid: 'n9', title: 'Plan' });
  vi.stubGlobal('window', new EventTarget());
});
afterEach(() => vi.unstubAllGlobals());

it.each([['no file is open in a pane', null], ['the open files are from the same Project', '4']])('lets the workspace open the file when %s', async (_when, openProjectId) => {
  await createFile(creators, 'notes', 'Plan', '4', openProjectId, navigate);
  expect(create).toHaveBeenCalledExactlyOnceWith('Plan', '4', { silent: false });
  expect(navigate).not.toHaveBeenCalled();
});

it('opens a file for another Project as a page of its own, and never in the pane in use (ERD-014.14)', async () => {
  await createFile(creators, 'notes', 'Plan', '5', '4', navigate);
  expect(create).toHaveBeenCalledExactlyOnceWith('Plan', '5', { silent: true });
  expect(navigate).toHaveBeenCalledExactlyOnceWith('/notes/n9?pid=5');
});

it('stays where it is when that file was not made', async () => {
  create.mockResolvedValue(null);
  await createFile(creators, 'notes', 'Plan', '5', '4', navigate);
  expect(navigate).not.toHaveBeenCalled();
});

it.each([
  ['the Project of the open file', { projectId: '4' }, 5, 4],
  ['the open Project page when no file is open', null, 5, 5],
  ['none for an open file without a Project', { projectId: null }, 5, undefined],
  ['none when nothing is open', null, undefined, undefined],
  ['none when the user may not add files there', { projectId: '6' }, 5, undefined],
])('picks %s (ERD-014.14)', (_what, file, page, id) => {
  expect(newFileProject([{ id: 4 }, { id: 5 }, { id: 6, can_add_files: false }], file, page)?.id).toBe(id);
});
