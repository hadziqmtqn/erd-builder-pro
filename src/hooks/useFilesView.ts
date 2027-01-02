import { useState } from 'react';
import type { FilesView } from '@/components/project-files/ViewSwitch';

const readView = (key: string, start: FilesView): FilesView => {
  try {
    const saved = localStorage.getItem(key);
    return saved === 'cards' || saved === 'list' ? saved : start;
  } catch { return start; }
};

/** The table or the cards of a page: what the user chose in this browser, or else what the page starts with. */
export function useFilesView(key = 'project-files-view', start: FilesView = 'list'): [FilesView, (view: FilesView) => void] {
  const [view, setView] = useState(() => readView(key, start));
  return [view, next => {
    setView(next);
    try { localStorage.setItem(key, next); } catch { /* The choice then lasts until the page closes. */ }
  }];
}
