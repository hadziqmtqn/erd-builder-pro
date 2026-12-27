import { describe, expect, it, vi } from 'vitest';
import { drawingContentKey, hasSameDrawingContent, readDrawing, reloadedDrawingData } from './drawing-content';

const element = (id: string, extra = {}) => ({ id, type: 'freedraw', x: 1, version: 1, versionNonce: 1, updated: 1, isDeleted: false, ...extra });
const photo = (dataURL: string) => ({ photo: { id: 'photo', dataURL } });
const file = (elements: any[], files = {}, appState: any = { viewBackgroundColor: '#ffffff', scrollX: 1 }) => JSON.stringify({ elements, appState, files });

describe('BUG-184 what counts as a change of a Drawing', () => {
  const scene = { elements: [element('a')], appState: { viewBackgroundColor: '#ffffff' }, files: photo('data:image/png;base64,cG5n') };
  const key = drawingContentKey(scene);

  it.each([
    ['panning, zooming or selecting', { appState: { ...scene.appState, scrollX: 9, zoom: { value: 2 }, selectedElementIds: { a: true } } }],
    ['what Excalidraw counts for itself', { elements: [element('a', { version: 7, versionNonce: 7, updated: 7, status: 'error' })] }],
    ['an element that was deleted before it could be seen', { elements: [element('a'), element('click', { isDeleted: true })] }],
  ])('not %s', (_what, change) => {
    expect(drawingContentKey({ ...scene, ...change })).toBe(key);
  });

  it.each([
    ['a moved element', { elements: [element('a', { x: 2 })] }],
    ['a deleted element', { elements: [element('a', { isDeleted: true })] }],
    ['a new background', { appState: { viewBackgroundColor: '#000000' } }],
    ['an image that is stored now', { files: photo('/api/serve/photo.png') }],
    ['a new image', { files: { ...scene.files, second: { id: 'second', dataURL: 'data:image/png;base64,cG5n' } } }],
  ])('but %s', (_what, change) => {
    expect(drawingContentKey({ ...scene, ...change })).not.toBe(key);
  });
});

describe('BUG-184 reloading a Drawing', () => {
  const stored = file([element('a')], photo('https://storage.test/photo.png?X-Amz-Signature=old'));
  const signedAgain = file([element('a')], photo('https://storage.test/photo.png?X-Amz-Signature=new'));
  const edited = file([element('a'), element('b')]);
  const restored = file([element('c')]);

  it('sees that only the image addresses were signed again', () => {
    expect(hasSameDrawingContent(stored, signedAgain)).toBe(true);
    expect(hasSameDrawingContent(stored, edited)).toBe(false);
    expect(hasSameDrawingContent('', '')).toBe(true);
    expect(hasSameDrawingContent('', stored)).toBe(false);
    expect(hasSameDrawingContent('not a drawing', '{')).toBe(false);
  });

  it('keeps strokes that are newer than what comes back', () => {
    expect(reloadedDrawingData(edited, signedAgain, [stored])).toBe(edited);
    expect(reloadedDrawingData(edited, stored, [undefined, stored])).toBe(edited);
  });

  it('takes the new image addresses when there are no newer strokes', () => {
    expect(reloadedDrawingData(stored, signedAgain, [stored])).toBe(signedAgain);
  });

  it('keeps them when the reload failed', () => {
    expect(reloadedDrawingData(edited, null, [stored])).toBe(edited);
  });

  it('takes content that was really replaced', () => {
    expect(reloadedDrawingData(edited, restored, [stored])).toBe(restored);
    expect(reloadedDrawingData(edited, '', [stored])).toBe('');
  });

  it('takes whatever is loaded into a file without content', () => {
    expect(reloadedDrawingData(undefined, stored, [stored])).toBe(stored);
    expect(reloadedDrawingData(undefined, null, [stored])).toBe('');
  });
});

describe('reading a Drawing file', () => {
  it('reads an empty or damaged file as no scene', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const data of [undefined, null, '', '[]', '{']) expect(readDrawing(data)).toBeNull();
  });

  it('cleans image addresses and leaves out who else was there', () => {
    const scene = readDrawing(file([element('a')], photo('https://storage.test/photo.png\\n '), { collaborators: {}, zoom: 1 }))!;
    expect(scene.files.photo.dataURL).toBe('https://storage.test/photo.png');
    expect(scene.appState).toEqual({ zoom: 1 });
    expect(scene.elements).toHaveLength(1);
  });
});
