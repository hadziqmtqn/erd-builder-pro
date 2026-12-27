import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const effects = vi.hoisted(() => [] as (() => (() => void) | undefined)[]);
vi.mock('react', () => ({ useEffect: (effect: () => undefined) => { effects.push(effect); } }));

import { announceReplacedContent, reportNoteTyping } from '../lib/open-file-edits';
import { useNoteContentRequests } from './useNoteContentRequests';

beforeEach(() => {
  effects.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
});
afterEach(() => { vi.useRealTimers(); });

function setup() {
  let html = '<p>typed here</p>';
  const setContent = vi.fn((content: string) => { html = content; });
  const editor = { isDestroyed: false, getHTML: () => html, commands: { setContent } };
  const reportChange = vi.fn();
  const onChangeTimeoutRef: { current: NodeJS.Timeout | null } = { current: setTimeout(() => reportChange(), 150) };
  const recentLocalContentRef = { current: ['<p>theirs</p>'] };
  useNoteContentRequests({ editor: editor as any, documentUid: 'file', onChangeTimeoutRef, recentLocalContentRef, reportChange });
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
