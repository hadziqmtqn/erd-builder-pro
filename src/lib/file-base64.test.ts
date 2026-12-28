import { expect, it, vi } from 'vitest';
import { fileToBase64 } from './file-base64';

it('keeps the bytes of a file that is not UTF-8 text (BUG-206)', async () => {
  vi.stubGlobal('FileReader', class {
    result = ''; onload = () => {};
    async readAsDataURL(file: Blob) {
      this.result = `data:application/sql;base64,${Buffer.from(await file.arrayBuffer()).toString('base64')}`;
      this.onload();
    }
  });
  const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
  expect([...Buffer.from(await fileToBase64(new Blob([bytes])), 'base64')]).toEqual([...bytes]);
  expect(await fileToBase64(new Blob([]))).toBe('');
  vi.unstubAllGlobals();
});
