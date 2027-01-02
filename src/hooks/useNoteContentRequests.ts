import { useEffect, type MutableRefObject } from 'react';
import type { Editor } from '@tiptap/react';
import { onReplacedContent, onReportNoteTyping, type OpenFileEdits } from '@/lib/open-file-edits';
import { clearUndoHistory } from '@/lib/tiptap/undo-history';

/** HTML for comparison: keeps format attributes (style) and drops Tiptap's serializer noise (empty class, whitespace). */
export const htmlContent = (html: string) =>
  html.replace(/\s*class=""\s*/g, '').replace(/\s+/g, ' ').trim();

interface UseNoteContentRequestsParams {
  editor: Editor | null;
  /** The note's content in the workspace. */
  content?: string;
  documentUid: string | null;
  /** Set while typing waits to be reported to the workspace. */
  onChangeTimeoutRef: MutableRefObject<NodeJS.Timeout | null>;
  /** Content typed in this tab, which the editor otherwise ignores when it comes back. */
  recentLocalContentRef: MutableRefObject<string[]>;
  reportChange: () => void;
  edits?: OpenFileEdits;
}

/** Shows the workspace's content in the Note editor, and answers what it asks while the note is loaded again (BUG-191). */
export function useNoteContentRequests({ editor, content, documentUid, onChangeTimeoutRef, recentLocalContentRef, reportChange, edits }: UseNoteContentRequestsParams) {
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (typeof content !== 'string') return;

    const normalizedIncoming = htmlContent(content);

    // Autosave writes the same local edits back into React state after async
    // persistence. Re-applying that content with setContent resets ProseMirror
    // selection and can throw the caret to another paragraph while the user is
    // still typing.
    if (recentLocalContentRef.current.includes(normalizedIncoming)) {
      return;
    }

    const currentHtml = editor.getHTML();
    if (currentHtml === content) return;

    // If the only difference is serializer noise, keep the live editor document
    // untouched so selection stays exactly where the user left it.
    if (htmlContent(currentHtml) === normalizedIncoming) {
      return;
    }

    editor.commands.setContent(content, { emitUpdate: false });
    // Undo takes back a change of the AI Assistant, but must not bring back what a loaded version replaced (BUG-207).
    if (content === edits?.loaded) clearUndoHistory(editor);
  }, [editor, content]);

  useEffect(() => {
    if (!editor || !documentUid) return;
    const stopWaiting = () => {
      if (!onChangeTimeoutRef.current) return false;
      clearTimeout(onChangeTimeoutRef.current);
      onChangeTimeoutRef.current = null;
      if (edits) edits.typing = null;
      return true;
    };
    const stopReporting = onReportNoteTyping(documentUid, () => { if (stopWaiting()) reportChange(); });
    const stopReplacing = onReplacedContent(documentUid, content => {
      if (content === undefined || editor.isDestroyed) return;
      stopWaiting();
      recentLocalContentRef.current = [];
      if (htmlContent(editor.getHTML()) === htmlContent(content)) return;
      editor.commands.setContent(content, { emitUpdate: false });
      clearUndoHistory(editor);
    });
    return () => { stopReporting(); stopReplacing(); };
  }, [editor, documentUid, onChangeTimeoutRef, recentLocalContentRef, reportChange]);
}
