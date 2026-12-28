import type { Editor } from '@tiptap/core';

/**
 * Empties the Undo and Redo history of an editor (BUG-207). Replacing the text with `addToHistory: false` is not enough:
 * the older steps stay in the history, and Undo still brings back a block that was deleted at the end of the note.
 */
export function clearUndoHistory(editor: Editor) {
  const { plugins } = editor.state;
  // A plugin that is taken out and put back starts again. The other plugins keep their state.
  editor.unregisterPlugin('history');
  editor.view.updateState(editor.state.reconfigure({ plugins }));
}
