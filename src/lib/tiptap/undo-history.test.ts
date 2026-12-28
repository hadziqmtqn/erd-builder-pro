import { beforeEach, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { clearUndoHistory } from './undo-history';

const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const changes = new PluginKey<number>('changes');
const countChanges = new Plugin<number>({ key: changes, state: { init: () => 0, apply: (tr, count) => count + (tr.docChanged ? 1 : 0) } });

let editor: Editor;
beforeEach(() => {
  vi.stubGlobal('document', { createElement: () => ({}) });
  vi.stubGlobal('navigator', { platform: '', userAgent: '' });
  editor = new Editor({ element: null, extensions: [StarterKit], content: doc('One') });
  // As an editor on a page.
  Object.defineProperty(editor, 'isDestroyed', { value: false });
  editor.view.updateState(editor.state.reconfigure({ plugins: [...editor.extensionManager.plugins, countChanges] }));
});
const type = (text: string) => editor.view.dispatch(editor.state.tr.insertText(text, 1));

it('forgets the edits before a replacement and keeps the ones after it (BUG-207)', () => {
  type('My ');
  editor.commands.setContent(doc('Theirs'), { emitUpdate: false });
  clearUndoHistory(editor);
  expect(editor.commands.undo()).toBe(false);
  expect(editor.commands.redo()).toBe(false);
  expect(editor.getText()).toBe('Theirs');
  type('My ');
  expect(editor.commands.undo()).toBe(true);
  expect(editor.getText()).toBe('Theirs');
  expect(editor.commands.redo()).toBe(true);
  expect(editor.getText()).toBe('My Theirs');
});

it('leaves the other plugins, their order and their state alone (BUG-207)', () => {
  type('My ');
  const { plugins } = editor.state;
  clearUndoHistory(editor);
  expect(editor.state.plugins).toEqual(plugins);
  expect(changes.getState(editor.state)).toBe(1);
});

it('is needed: after a replacement outside the history, Undo still brings a deleted block back (BUG-207)', () => {
  const deleteLastBlockAndReplace = () => {
    editor.commands.setContent({ type: 'doc', content: [...doc('One').content, ...doc('Two').content] }, { emitUpdate: false });
    editor.view.dispatch(editor.state.tr.setMeta('closeHistory$', true).delete(5, 10));
    editor.chain().setMeta('addToHistory', false).setContent(doc('Theirs'), { emitUpdate: false }).run();
    expect(editor.getText()).toBe('Theirs');
  };
  deleteLastBlockAndReplace();
  editor.commands.undo();
  expect(editor.getText()).toContain('Two');

  deleteLastBlockAndReplace();
  clearUndoHistory(editor);
  editor.commands.undo();
  expect(editor.getText()).toBe('Theirs');
});
