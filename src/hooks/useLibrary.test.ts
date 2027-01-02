import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

const { apiFetch, notify } = vi.hoisted(() => ({ apiFetch: vi.fn(), notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() } }));
vi.mock('@/lib/api', () => ({ apiFetch }));
vi.mock('@/lib/notify', () => ({ notify }));

import type { LibraryItem } from '@/lib/library';
import { useLibrary } from './useLibrary';

function library() {
  let hook!: ReturnType<typeof useLibrary>;
  renderToStaticMarkup(createElement(() => { hook = useLibrary({ tab: 'all', sort: 'size', q: '', page: 1 }); return null; }));
  return hook;
}
const image = { key: 'k' } as LibraryItem;
const answer = (status: number, body: object = {}) => apiFetch.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
const lastError = () => notify.error.mock.lastCall!;
beforeEach(() => vi.clearAllMocks());

it('offers no second try when the image is gone or no longer theirs to change', async () => {
  answer(404);
  await library().restore(image);
  expect(lastError()).toEqual(['Image not restored', { id: 'library', description: 'It is no longer under Deleted, or you can no longer restore it.' }]);
  answer(404);
  await library().remove(image);
  expect(lastError()).toEqual(['Image not deleted', { id: 'library', description: 'It is no longer in the Library, or you can no longer delete it.' }]);
});

it('says the same when Undo of several images comes too late', async () => {
  answer(200, { deleted: 5, bytes: 10, deleted_at: '2027-01-02T05:00:00.000Z' });
  expect(await library().removeUnused()).toBe(true);
  answer(404);
  notify.success.mock.lastCall![1].action.onClick();
  await vi.waitFor(() => expect(notify.error).toHaveBeenCalled());
  expect(lastError()).toEqual(['Images not restored', { id: 'library', description: 'They are no longer under Deleted, or you can no longer restore them.' }]);
});

it('closes the question when the user may no longer delete the images of others', async () => {
  answer(404);
  expect(await library().removeUnused()).toBe(true);
  expect(lastError()).toEqual(['No image was deleted', { id: 'library', description: 'You can no longer delete the unused images of this workspace.' }]);
});

it('offers a second try when the server did not answer', async () => {
  apiFetch.mockRejectedValueOnce(new Error('offline'));
  await library().remove(image);
  expect(lastError()[1].action.label).toBe('Try again');
  answer(500);
  await library().restore(image);
  expect(lastError()[1].action.label).toBe('Try again');
});
