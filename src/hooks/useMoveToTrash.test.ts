import { beforeEach, describe, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const page = vi.hoisted(() => ({ navigate: vi.fn(), panes: null as any, order: [] as string[], isDeleted: true, isRestored: true, problem: null as Error | null }));
vi.mock('react-router-dom', () => ({ useNavigate: () => page.navigate }));
vi.mock('@/contexts/FilePanesContext', () => ({ useFilePanes: () => page.panes }));
vi.mock('./useDbClients', () => ({ useDbClients: () => ({ deleteDbClient: vi.fn() }) }));
vi.mock('@/lib/restore-file', () => ({ restoreFile: async () => page.isRestored }));
vi.mock('@/providers/WorkspaceContext', () => ({
  useWorkspace: () => ({
    isGuest: false, fetchTrash: async () => {},
    failedSaves: { size: 0 },
    flushPendingSaves: async () => { page.order.push('save'); if (page.problem) throw page.problem; },
    deleteDiagram: async () => { page.order.push('delete'); return page.isDeleted; },
  }),
}));

import { UnsavedChangesError } from '@/lib/failed-saves';
import { PANE_FIND } from '@/lib/file-panes';
import { text } from '@/lib/testing-react';
import { isTrashed } from '@/lib/trashed-files';
import { useMoveToTrash } from './useMoveToTrash';

const file = { type: 'erd' as const, uid: 'shop', title: 'Shop', projectId: '1' };
const open = { file, next: '/projects/p1' };
const undo = () => toast.success.mock.calls.at(-1)![1].action.onClick();
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(page, { panes: null, order: [], isDeleted: true, isRestored: true, problem: null });
  vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { pathname: open.next } }));
});
const move = (at?: typeof open) => useMoveToTrash()({ type: 'erd', uid: 'shop', name: 'Shop' }, at);

describe('ERD-014.2 moving one file to the Trash', () => {
  it('saves the last edit first, leaves the file, and Undo opens it again', async () => {
    await move(open);
    expect(page.order).toEqual(['save', 'delete']);
    expect(page.navigate).toHaveBeenLastCalledWith(open.next, { replace: true });
    expect(text(toast.success.mock.calls[0][0])).toBe('Shop moved to Trash');
    expect(isTrashed('erd:shop')).toBe(true);

    undo();
    await settle();
    expect(isTrashed('erd:shop')).toBe(false);
    expect(page.navigate).toHaveBeenLastCalledWith(expect.stringContaining('/diagrams/shop'), { replace: true });
  });

  it('keeps a file whose last edit the browser could not store', async () => {
    page.problem = new UnsavedChangesError();
    await move(open);
    expect(page.order).toEqual(['save']);
    expect(page.navigate).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('goes on after another problem while saving', async () => {
    page.problem = new Error('The file is gone');
    await move(open);
    expect(page.order).toEqual(['save', 'delete']);
  });

  it('Undo does not take the user away from the page they went to since', async () => {
    await move(open);
    vi.stubGlobal('window', { location: { pathname: '/trash' } });
    undo();
    await settle();
    expect(page.navigate).toHaveBeenCalledTimes(1);
  });

  it('closes only its own pane in split view', async () => {
    page.panes = { files: [file, { ...file, uid: 'blog' }], close: vi.fn() };
    await move(open);
    expect(page.panes.close).toHaveBeenCalledWith(file);
    expect(page.navigate).not.toHaveBeenCalled();
  });

  it('from the sidebar it saves and closes the file in its own pane, also when another pane is in use', async () => {
    const save = (name: string) => async () => { page.order.push(name); return true; };
    const pane = { isSplit: true, flush: save('save pane'), close: vi.fn(), workspace: { isGuest: false, fetchTrash: async () => {}, failedSaves: { size: 0 }, deleteDiagram: save('delete in pane') } };
    window.addEventListener(PANE_FIND, event => { const { detail } = event as CustomEvent; if (detail.key === 'erd:shop') detail.pane = pane; });
    await move(open);
    expect(page.order).toEqual(['save pane', 'delete in pane']);
    expect(pane.close).toHaveBeenCalledTimes(1);
    expect(page.navigate).not.toHaveBeenCalled();
  });

  it('from a list it stays on the page', async () => {
    await move();
    expect(page.order).toEqual(['delete']);
    expect(page.navigate).not.toHaveBeenCalled();
  });

  it('a refused delete leaves the file open and says so', async () => {
    page.isDeleted = false;
    const before = isTrashed('erd:shop');
    await move(open);
    expect(page.navigate).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(text(toast.error.mock.calls[0][0])).toBe('Shop was not moved to Trash');
    expect(toast.error.mock.calls[0][1].action.label).toBe('Try again');
    expect(isTrashed('erd:shop')).toBe(before);
  });

  it('a refused Undo says that the file is still in the Trash', async () => {
    await move(open);
    page.isRestored = false;
    undo();
    await settle();
    expect(text(toast.error.mock.calls[0][0])).toBe('Shop was not restored');
    expect(isTrashed('erd:shop')).toBe(true);
  });
});
