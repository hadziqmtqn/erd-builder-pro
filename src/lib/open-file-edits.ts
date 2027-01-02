import { ChangeSignal } from './change-signal';

/**
 * The edits of one feature's open file, shared by its autosave, its loader and Load latest (BUG-191). A plain object, so
 * a timer or a loader always reads the current state and not the one from the render that started it.
 */
export interface OpenFileEdits {
  /** Grows with every edit, so a loader sees that something was edited while it waited for the server. */
  revision: number;
  /** The file whose newest edit is not in its draft yet. */
  waiting: string | null;
  /** The file whose content Load latest or Restore version is replacing. Its edits are held until that ends. */
  replacing: string | null;
  /** The draft write in progress. */
  writing: Promise<unknown>;
  /**
   * Content that a loader put on screen and that was not made in this editor. The editor that replaces its own content
   * with it empties its Undo history, or Undo would bring back what was replaced (BUG-207). Null after the next edit.
   */
  loaded: string | null;
  /** The file whose editor has typed text that it did not report yet; it does so after a short pause. */
  typing: string | null;
  /** Called after `waiting` or `typing` changed, for the save status. */
  subscribe: ChangeSignal['subscribe'];
}

export function createOpenFileEdits(): OpenFileEdits {
  const signal = new ChangeSignal();
  let waiting: string | null = null;
  let typing: string | null = null;
  return {
    revision: 0, replacing: null, writing: Promise.resolve(), loaded: null,
    get waiting() { return waiting; },
    set waiting(uid) {
      if (uid === waiting) return;
      waiting = uid;
      signal.emit();
    },
    get typing() { return typing; },
    set typing(uid) {
      if (uid === typing) return;
      typing = uid;
      signal.emit();
    },
    subscribe: signal.subscribe,
  };
}

/** How often a held edit looks whether the replacement has ended. */
export const HELD_EDIT_RETRY_MS = 100;

const REPORT_TYPING = 'workspace:report-note-typing';
const CONTENT_REPLACED = 'workspace:file-content-replaced';

function announce(name: string, uid: string, content?: string) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(name, { detail: { uid, content } }));
}

function listen(name: string, uid: string, handler: (content?: string) => void) {
  const answer = (event: Event) => {
    const detail = (event as CustomEvent<{ uid: string; content?: string }>).detail;
    if (detail.uid === uid) handler(detail.content);
  };
  window.addEventListener(name, answer);
  return () => window.removeEventListener(name, answer);
}

/** The Note editor reports typing after a short pause. This makes it report at once, before anyone reads `OpenFileEdits`. */
export const reportNoteTyping = (uid: string) => announce(REPORT_TYPING, uid);
export const onReportNoteTyping = (uid: string, handler: () => void) => listen(REPORT_TYPING, uid, handler);

/** Tells the editor of a file that the server's version takes the place of what it shows, whatever was typed before. */
export const announceReplacedContent = (uid: string, content?: string) => announce(CONTENT_REPLACED, uid, content);
export const onReplacedContent = (uid: string, handler: (content?: string) => void) => listen(CONTENT_REPLACED, uid, handler);
