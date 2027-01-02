import { describe, expect, it } from 'vitest';
import { addedBy, alsoIn, imageName, typeOfImage, typeText, untilText, whyKept, type LibraryFile, type LibraryItem } from './library';

const file = (title: string, rest: Partial<LibraryFile> = {}): LibraryFile => ({ type: 'notes', uid: title, title, is_deleted: false, ...rest });
const image = (rest: Partial<LibraryItem> = {}): LibraryItem => ({
  key: 'k', feature: 'notes', mime_type: 'image/webp', bytes: 1, status: 'in_use', files: [], from: null, uploaded_by_name: 'Sari', is_own: false,
  created_at: '2026-12-22T05:00:00Z', deleted_at: null, can_delete: false, can_restore: false, preview_url: null, ...rest,
});

describe('the name of an image', () => {
  it('is the first file that uses it', () => {
    const item = image({ files: [file('Plan'), file('Sketch', { type: 'drawings' }), file('Spec')] });
    expect([imageName(item), alsoIn(item), typeOfImage(item)]).toEqual(['Plan', 'Also in Sketch, Spec', 'notes']);
  });
  it('says where an image came from when no file shows it', () => {
    expect(imageName(image({ status: 'unused', from: file('Plan') }))).toBe('From Plan');
  });
  it('names no file that the user cannot open or that is gone', () => {
    expect([imageName(image()), imageName(image({ feature: 'drawings' })), typeOfImage(image({ feature: 'drawings' }))]).toEqual(['From a note', 'From a drawing', 'drawings']);
  });
});

describe('whyKept', () => {
  it('says nothing when it can be deleted', () => expect(whyKept(image({ status: 'unused', can_delete: true }))).toBeNull());
  it('counts the files to remove it from', () => {
    expect(whyKept(image({ files: [file('a')] }))).toBe('To delete this image, remove it from that file first.');
    expect(whyKept(image({ files: [file('a'), file('b')] }))).toBe('To delete this image, remove it from those 2 files first.');
    expect(whyKept(image({ files: [file('a', { is_deleted: true })] }))).toContain('from the Trash');
  });
  it('names who can delete it', () => {
    expect(whyKept(image({ status: 'unused' }))).toBe('Only Sari or a Manager can delete this image.');
    expect(whyKept(image({ status: 'unused', uploaded_by_name: null }))).toBe('Only a Manager can delete this image.');
  });
  it('gives every possible reason when no file can be named', () => expect(whyKept(image())).toMatch(/older version.*cannot open.*being saved/));
});

it('writes types, people and dates as on the page', () => {
  expect(['image/webp', 'image/svg+xml', 'image/png', 'image/jpeg'].map(typeText)).toEqual(['WebP', 'SVG', 'PNG', 'JPEG']);
  expect([addedBy(image()), addedBy(image({ is_own: true })), addedBy(image({ uploaded_by_name: null }))]).toEqual(['Sari', 'You', 'Unknown']);
  expect(untilText(image({ status: 'deleted', deleted_at: '2026-12-28T05:00:00Z' }))).toBe('Until 27 Jan');
});
