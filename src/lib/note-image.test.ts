import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./api', () => ({ apiFetch: vi.fn() }));

import { apiFetch } from './api';
import { storeNoteImage } from './note-image';

const image = () => new File(['png'], 'photo.png', { type: 'image/png' });
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('sessionStorage', { getItem: () => null });
  vi.stubGlobal('FileReader', class {
    result = ''; onload = () => {};
    async readAsDataURL(file: Blob) {
      this.result = `data:${file.type};base64,${Buffer.from(await file.arrayBuffer()).toString('base64')}`;
      this.onload();
    }
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('storeNoteImage', () => {
  it('keeps a guest image inside the note without asking the server (ERD-012.1)', async () => {
    vi.stubGlobal('sessionStorage', { getItem: (key: string) => (key === 'auth_mode' ? 'guest' : null) });
    expect(await storeNoteImage(image(), 'note-1')).toBe('data:image/png;base64,cG5n');
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('uploads the image of a signed-in user for its note', async () => {
    vi.mocked(apiFetch).mockResolvedValue(answer(200, { url: ' /api/serve/notes/photo.webp\\n' }));
    expect(await storeNoteImage(image(), 'note-1')).toBe('/api/serve/notes/photo.webp');
    const [path, init] = vi.mocked(apiFetch).mock.calls[0];
    expect(path).toBe('/api/upload');
    const body = init?.body as FormData;
    expect([body.get('feature'), body.get('document'), (body.get('image') as File).name]).toEqual(['notes', 'note-1', 'photo.png']);
  });

  it.each([
    ['the reason the server gives', answer(413, { error: 'Storage is full' }), 'Storage is full'],
    ['a general message without one', new Response('Bad gateway', { status: 502 }), 'Upload failed'],
    ['a missing address', answer(200, {}), 'Upload did not return an image URL'],
  ])('fails with %s', async (_case, response, message) => {
    vi.mocked(apiFetch).mockResolvedValue(response);
    await expect(storeNoteImage(image())).rejects.toThrow(message);
  });
});
