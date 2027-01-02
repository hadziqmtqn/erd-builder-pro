import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createFile } from './new-file';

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
