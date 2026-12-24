import { beforeEach, expect, it, vi } from 'vitest';

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ apiFetch }));

import { isPublicDocumentRequest, loadPublicDocument } from './public-document';
import { getSharePathInfo } from './urlUtils';

const answer = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

beforeEach(() => { apiFetch.mockReset().mockResolvedValue(answer(200, { uid: 'u1' })); });

it('requests every shared file from a route the API serves (BUG-142)', async () => {
  for (const kind of ['diagram', 'note', 'drawing', 'flowchart']) {
    const share = getSharePathInfo(`/view/${kind}/u1`)!;
    await expect(loadPublicDocument(share)).resolves.toEqual({ data: { uid: 'u1' } });
  }
  expect(apiFetch.mock.calls.map(([url]) => url)).toEqual([
    '/api/diagrams/public/u1', '/api/notes/public/u1', '/api/drawings/public/u1', '/api/flowcharts/public/u1',
  ]);
});

it('reports an answer that is not JSON', async () => {
  apiFetch.mockResolvedValue({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } });
  await expect(loadPublicDocument({ type: 'notes', uid: 'u1' })).rejects.toThrow('Received invalid response from server');
});

it('sends the access token only when there is one', async () => {
  await loadPublicDocument({ type: 'notes', uid: 'u1' });
  await loadPublicDocument({ type: 'notes', uid: 'u1' }, 'secret');
  expect(apiFetch.mock.calls.map(([, init]) => init.headers['x-share-token'])).toEqual([undefined, 'secret']);
});

it('leaves the wording for a locked file to the token form', async () => {
  apiFetch.mockResolvedValue(answer(401, { error: 'Invalid access token' }));
  await expect(loadPublicDocument({ type: 'erd', uid: 'u1' })).resolves.toEqual({ forbidden: { status: 401 } });
});

it('returns the refusal for a private, expired or missing file', async () => {
  for (const [status, title] of [[403, 'Access Denied'], [404, 'Not Found']] as const) {
    apiFetch.mockResolvedValue(answer(status, { error: 'reason' }));
    await expect(loadPublicDocument({ type: 'erd', uid: 'u1' })).resolves.toEqual({ forbidden: { title, message: 'reason', status } });
  }
});

it('throws when the server fails, so the caller can report it', async () => {
  apiFetch.mockResolvedValue(answer(500, { error: 'Failed to fetch public note' }));
  await expect(loadPublicDocument({ type: 'notes', uid: 'u1' })).rejects.toThrow('Failed to fetch public note');
});

it('recognises only the public file requests', () => {
  expect(isPublicDocumentRequest('/api/notes/public/u1')).toBe(true);
  expect(isPublicDocumentRequest('https://api.test/api/diagrams/public/u1')).toBe(true);
  expect(isPublicDocumentRequest('/api/notes/u1')).toBe(false);
  expect(isPublicDocumentRequest('/api/teams?next=/api/notes/public/u1')).toBe(false);
});
