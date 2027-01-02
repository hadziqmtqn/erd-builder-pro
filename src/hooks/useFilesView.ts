import { useState } from 'react';
import type { FilesView } from '@/components/project-files/ViewSwitch';

const KEY = 'project-files-view';
const readView = (): FilesView => {
  try { return localStorage.getItem(KEY) === 'cards' ? 'cards' : 'list'; } catch { return 'list'; }
};

/** The table, or the cards when the user chose them in this browser. */
export function useFilesView(): [FilesView, (view: FilesView) => void] {
  const [view, setView] = useState(readView);
  return [view, next => {
    setView(next);
    try { localStorage.setItem(KEY, next); } catch { /* The choice then lasts until the page closes. */ }
  }];
}
