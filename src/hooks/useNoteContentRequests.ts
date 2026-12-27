import { useEffect, type MutableRefObject } from 'react';
import type { Editor } from '@tiptap/react';
import { onReplacedContent, onReportNoteTyping } from '@/lib/open-file-edits';

/** HTML for comparison: keeps format attributes (style) and drops Tiptap's serializer noise (empty class, whitespace). */
export const htmlContent = (html: string) =>
  html.replace(/\s*class=""\s*/g, '').replace(/\s+/g, ' ').trim();

interface UseNoteContentRequestsParams {
  editor: Editor | null;
  documentUid: string | null;
  /** Set while typing waits to be reported to the workspace. */
  onChangeTimeoutRef: MutableRefObject<NodeJS.Timeout | null>;
  /** Content typed in this tab, which the editor otherwise ignores when it comes back. */
  recentLocalContentRef: MutableRefObject<string[]>;
  reportChange: () => void;
}

/** What the workspace asks of the Note editor while the note is loaded again (BUG-191). */
export function useNoteContentRequests({ editor, documentUid, onChangeTimeoutRef, recentLocalContentRef, reportChange }: UseNoteContentRequestsParams) {
  useEffect(() => {
    if (!editor || !documentUid) return;
    const stopWaiting = () => {
      if (!onChangeTimeoutRef.current) return false;
      clearTimeout(onChangeTimeoutRef.current);
      onChangeTimeoutRef.current = null;
      return true;
    };
    const stopReporting = onReportNoteTyping(documentUid, () => { if (stopWaiting()) reportChange(); });
    const stopReplacing = onReplacedContent(documentUid, content => {
      if (content === undefined || editor.isDestroyed) return;
      stopWaiting();
      recentLocalContentRef.current = [];
      if (htmlContent(editor.getHTML()) !== htmlContent(content)) editor.commands.setContent(content, { emitUpdate: false });
    });
    return () => { stopReporting(); stopReplacing(); };
  }, [editor, documentUid, onChangeTimeoutRef, recentLocalContentRef, reportChange]);
}
