import type { ReactNode } from 'react';
import { useFilePanes } from '@/contexts/FilePanesContext';
import { paneKey, type PaneFile } from '@/lib/file-panes';

/**
 * The area of one open file, under its row. An ERD or a Flowchart lies free on the page, so that its canvas also shows
 * behind the top bar and the file row; a note and a drawing are a sheet of their own. Side by side every file has a
 * frame, and the one that is in use has a stronger line. `src/index.css` holds the look, because the canvas itself has
 * to follow it.
 */
export function FileBox({ type, file, children }: { type: PaneFile['type'] | null; file?: PaneFile; children: ReactNode }) {
  const panes = useFilePanes();
  const isSplit = Boolean(panes?.desktop && panes.files.length === 2);
  return (
    <div data-file-box={type === 'erd' || type === 'flowchart' ? 'canvas' : 'page'} data-split={isSplit || undefined} data-focus={(isSplit && file && panes?.focused === paneKey(file)) || undefined}>
      {children}
    </div>
  );
}
