import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetKnownFiles, knownFile, rememberFiles } from './known-files';
import { onDrawingExportRequest, requestDrawingExport } from './drawing-export';
import { textStats } from './text-stats';
import { draftSignal, forgetDraftStates, isDraftUnsent, noteDraftState } from './unsent-drafts';

describe('ERD-014.2 names that a list already showed', () => {
  beforeEach(forgetKnownFiles);

  it('finds a file by its uid and by its id', () => {
    rememberFiles('erd', [{ id: 7, uid: 'u7', name: 'Shop', project_id: 3 }]);
    expect(knownFile('erd', 'u7')).toEqual({ title: 'Shop', projectId: '3' });
    expect(knownFile('erd', '7')).toEqual(knownFile('erd', 'u7'));
  });

  it('keeps files of another type with the same id apart, and skips one without a name', () => {
    rememberFiles('notes', [{ id: 7, title: 'Plan' }, { id: 8, title: '' }]);
    expect(knownFile('erd', '7')).toBeUndefined();
    expect(knownFile('notes', '8')).toBeUndefined();
    expect(knownFile('notes', '7')).toEqual({ title: 'Plan', projectId: null });
  });

  it('reads the Project of a row in the recent files, which comes as an object', () => {
    rememberFiles('erd', [{ id: 7, uid: 'u7', name: 'Shop', project: { id: 3 } }, { id: 8, uid: 'u8', name: 'Blog', project: null }]);
    expect([knownFile('erd', 'u7')?.projectId, knownFile('erd', 'u8')?.projectId]).toEqual(['3', null]);
  });

  it('forgets them all, for the next user', () => {
    rememberFiles('notes', [{ id: 7, title: 'Plan' }]);
    forgetKnownFiles();
    expect(knownFile('notes', '7')).toBeUndefined();
  });
});

describe('ERD-014.2 drafts that still have to be sent', () => {
  beforeEach(forgetDraftStates);

  it('is unknown until the draft was read, and then told at once', () => {
    const told = vi.fn();
    const stop = draftSignal.subscribe(told);
    expect(isDraftUnsent('me', 'notes', 1)).toBeUndefined();
    noteDraftState('me', 'notes', 1, true);
    noteDraftState('me', 'notes', 1, true);
    expect(isDraftUnsent('me', 'notes', '1')).toBe(true);
    expect(told).toHaveBeenCalledTimes(1);
    stop();
  });

  it('keeps the drafts of two accounts apart', () => {
    noteDraftState('me', 'notes', 1, true);
    expect(isDraftUnsent('you', 'notes', 1)).toBeUndefined();
  });
});

describe('ERD-014.2 text of a note', () => {
  it('counts words, sentences, paragraphs and characters without spaces', () => {
    expect(textStats('<h1>Plan</h1> <p>Ship it. Then rest!</p> <p>Done</p>')).toEqual({ words: 6, sentences: 3, paragraphs: 2, characters: 24 });
  });
  it.each([undefined, '', '<p></p>'])('is all zero for %s', html => {
    expect(textStats(html)).toEqual({ words: 0, sentences: 0, paragraphs: 0, characters: 0 });
  });
});

describe('ERD-014.2 image export of a drawing', () => {
  it('reaches only the canvas of that drawing', () => {
    vi.stubGlobal('window', new EventTarget());
    const [mine, other] = [vi.fn(), vi.fn()];
    const stop = [onDrawingExportRequest(['u1', 1], mine), onDrawingExportRequest(['u2', undefined], other)];
    requestDrawingExport('u1');
    expect([mine.mock.calls.length, other.mock.calls.length]).toEqual([1, 0]);
    stop.forEach(end => end());
    requestDrawingExport('u1');
    expect(mine).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});
