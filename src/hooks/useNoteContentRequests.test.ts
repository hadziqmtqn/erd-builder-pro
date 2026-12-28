import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const effects = vi.hoisted(() => [] as (() => (() => void) | undefined)[]);
vi.mock('react', () => ({ useEffect: (effect: () => undefined) => { effects.push(effect); } }));
vi.mock('@/lib/tiptap/undo-history', () => ({ clearUndoHistory: vi.fn() }));

import { announceReplacedContent, createOpenFileEdits, reportNoteTyping } from '../lib/open-file-edits';
import { clearUndoHistory } from '../lib/tiptap/undo-history';
import { useNoteContentRequests } from './useNoteContentRequests';

beforeEach(() => {
  effects.length = 0;
  vi.mocked(clearUndoHistory).mockClear();
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
});
afterEach(() => { vi.useRealTimers(); });

function setup(content?: string, loaded: string | null = null) {
  let html = '<p>typed here</p>';
  const setContent = vi.fn((content: string) => { html = content; });
  const editor = { isDestroyed: false, getHTML: () => html, commands: { setContent } };
  const reportChange = vi.fn();
  const onChangeTimeoutRef: { current: NodeJS.Timeout | null } = { current: setTimeout(() => reportChange(), 150) };
  const recentLocalContentRef = { current: ['<p>theirs</p>'] };
  useNoteContentRequests({ editor: editor as any, content, edits: { ...createOpenFileEdits(), loaded }, documentUid: 'file', onChangeTimeoutRef, recentLocalContentRef, reportChange });
  const stop = effects.map(effect => effect());
  return { setContent, reportChange, onChangeTimeoutRef, recentLocalContentRef, stop: () => stop.forEach(end => end?.()) };
}

it('reports typing at once when the workspace asks, and only once (BUG-191)', () => {
  const { reportChange } = setup();
  reportNoteTyping('other');
  expect(reportChange).not.toHaveBeenCalled();
  reportNoteTyping('file');
  reportNoteTyping('file');
  vi.runAllTimers();
  expect(reportChange).toHaveBeenCalledOnce();
});

it('shows a replacing version even when this tab typed the same text before, and drops typing it has not reported (BUG-191)', () => {
  const { setContent, reportChange, recentLocalContentRef } = setup();
  announceReplacedContent('other', '<p>theirs</p>');
  expect(setContent).not.toHaveBeenCalled();
  announceReplacedContent('file', '<p>theirs</p>');
  vi.runAllTimers();
  expect(setContent).toHaveBeenCalledExactlyOnceWith('<p>theirs</p>', { emitUpdate: false });
  expect(recentLocalContentRef.current).toEqual([]);
  expect(reportChange).not.toHaveBeenCalled();
});

it('stops answering when the editor closes (BUG-191)', () => {
  const { setContent, stop } = setup();
  stop();
  announceReplacedContent('file', '<p>theirs</p>');
  expect(setContent).not.toHaveBeenCalled();
});

it('empties the Undo history when a loaded version replaces the text, and only then (BUG-207)', () => {
  const { setContent } = setup();
  announceReplacedContent('file', '<p>typed here</p>'); // What the editor shows already.
  expect(setContent).not.toHaveBeenCalled();
  expect(clearUndoHistory).not.toHaveBeenCalled();
  announceReplacedContent('file', '<p>newest</p>');
  expect(clearUndoHistory).toHaveBeenCalledOnce();
});

it.each([
  ['a loaded version', '<p>loaded</p>', '<p>loaded</p>', 1], ['a change of the AI Assistant', '<p>from the AI</p>', null, 0],
  ['what this tab typed before', '<p>theirs</p>', '<p>theirs</p>', 0], ['what the editor shows already', '<p>typed here</p>', '<p>typed here</p>', 0],
] as const)('knows whether %s empties the Undo history (BUG-207)', (_, content, loaded, times) => {
  setup(content, loaded);
  expect(clearUndoHistory).toHaveBeenCalledTimes(times);
});
