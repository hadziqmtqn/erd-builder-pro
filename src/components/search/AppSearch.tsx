import { useEffect, useMemo, useState } from 'react';
import type { NewFileType } from '@/components/file-tabs/types';
import { useSearchAnswer } from '@/hooks/useSearchAnswer';
import { useSearchSources, type FileInUse } from '@/hooks/useSearchSources';
import { searchGroups, type SearchFilter } from '@/lib/search-groups';
import { isSearchShortcut } from '@/lib/shortcuts';
import { SearchDialog } from './SearchDialog';

interface AppSearchProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  isGuest: boolean;
  workspaceName: string;
  inUse: FileInUse | null;
  newIn: string;
  newTypes: readonly NewFileType[];
  onCreate: (type: NewFileType, name: string) => void;
}

/** Another dialog has the keyboard. One that is closing, such as Search itself after Enter, has not. */
const hasOtherDialog = () => document.querySelector(':is([data-slot="dialog-content"], [data-slot="alert-dialog-content"]):not([data-closed])') !== null;

/** Search on every page, with ⌘K or Ctrl+K. Give it the workspace as its `key`: another one starts without any name of the last. */
export function AppSearch({ isOpen, onOpenChange, isGuest, workspaceName, inUse, newIn, newTypes, onCreate }: AppSearchProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SearchFilter>('all');
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) { setQuery(''); setFilter('all'); }
  }
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSearchShortcut(event) || event.isComposing || event.defaultPrevented) return;
      if (!isOpen && hasOtherDialog()) return;
      event.preventDefault();
      onOpenChange(!isOpen);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onOpenChange]);

  const text = query.trim();
  const { answer, isWaiting, hasFailed, retry } = useSearchAnswer(text, filter, isOpen, isGuest);
  const sources = useSearchSources({ answer, isOpen, inUse, newIn, newTypes, onCreate });
  const groups = useMemo(() => searchGroups(text, filter, sources), [text, filter, sources]);
  return (
    <SearchDialog isOpen={isOpen} onOpenChange={onOpenChange} query={query} onQueryChange={setQuery} filter={filter} onFilterChange={setFilter}
      groups={groups} isWaiting={isWaiting} hasFailed={hasFailed} onRetry={retry} workspaceName={workspaceName}
      onCreateNote={newTypes.includes('notes') ? name => onCreate('notes', name) : undefined} />
  );
}
