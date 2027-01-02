import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, Columns2, Folder, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CapsuleButton } from '@/components/ui/capsule';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { FILE_TYPE_LOOK } from '@/lib/file-type-look';
import { shortFileTime } from '@/lib/file-time';
import { cn } from '@/lib/utils';
import type { ProjectTab } from './types';

export interface OtherFilesListProps {
  projectName: string;
  /** Every file of the Project: the search looks through all of them. */
  files: readonly ProjectTab[];
  /** The files without a tab, the last used first. */
  rest: readonly ProjectTab[];
  isPhone?: boolean;
  isOpen: (file: ProjectTab) => boolean;
  /** Left out where split view never exists, such as on a phone. */
  split?: { blocked: string | null; onSplit: (file: ProjectTab) => void };
  onPick: (file: ProjectTab) => void;
  onSeeAll: () => void;
}

export function OtherFilesList({ projectName, files, rest, isPhone = false, isOpen, split, onPick, onSeeAll }: OtherFilesListProps) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  // On a phone the keyboard would cover the list, so the search waits for a tap there.
  useEffect(() => { if (!isPhone) inputRef.current?.focus(); }, [isPhone]);
  const wanted = query.trim().toLowerCase();
  const found = wanted ? files.filter(file => file.title.toLowerCase().includes(wanted)) : rest;

  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const stops = [inputRef.current, ...event.currentTarget.querySelectorAll<HTMLElement>('[data-list-stop]')].filter(stop => stop !== null);
    const index = stops.indexOf(document.activeElement as HTMLElement);
    event.preventDefault();
    stops[Math.min(stops.length - 1, Math.max(0, index + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };

  return (
    <div className="flex min-h-0 flex-col" onKeyDown={moveFocus}>
      <label className="flex h-9 shrink-0 items-center gap-2.5 px-2.5 pointer-coarse:h-11">
        <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <input ref={inputRef} type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={`Find a file in ${projectName}`} aria-label={`Find a file in ${projectName}`}
          onKeyDown={event => { if (event.key === 'Enter' && wanted && found[0]) onPick(found[0]); }}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground pointer-coarse:text-base [&::-webkit-search-cancel-button]:hidden" />
      </label>
      <div aria-hidden="true" className="mx-2.5 my-1.25 h-px shrink-0 bg-border" />
      <div className={cn('min-h-0 overflow-y-auto', isPhone ? 'max-h-[55dvh]' : 'max-h-80')}>
        <p className="truncate px-2.5 pt-1.5 pb-0.75 text-xs font-semibold text-muted-foreground">
          {wanted ? `Files in ${projectName}` : isPhone ? 'Other files' : `${rest.length} other ${rest.length === 1 ? 'file' : 'files'}`}
        </p>
        <ul aria-label={wanted ? `Files in ${projectName}` : 'Other files'}>
          {found.map(file => {
            const { icon: Icon, color } = FILE_TYPE_LOOK[file.type];
            const canSplit = Boolean(split && file.pane) && !isOpen(file);
            return (
              <li key={file.key} className="group/row relative">
                <button type="button" data-list-stop title={file.title} onClick={() => onPick(file)}
                  className={cn('flex min-h-8 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.25 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent pointer-coarse:min-h-11', canSplit && 'tap-beside-action')}>
                  <Icon aria-hidden="true" className={cn('size-4.25 shrink-0', color)} /><span className="min-w-0 flex-1 truncate">{file.title}</span>
                  <span className={cn('shrink-0 text-xs text-muted-foreground', canSplit && 'group-hover/row:opacity-0 group-focus-within/row:opacity-0 pointer-coarse:mr-10 pointer-coarse:opacity-100')}>{shortFileTime(file.updatedAt)}</span>
                </button>
                {canSplit && split && <Button type="button" variant="ghost" aria-label={`${split.blocked ?? 'Open in split view'}: ${file.title}`} title={split.blocked ?? 'Open in split view'}
                  aria-disabled={split.blocked ? true : undefined} onClick={() => split.onSplit(file)}
                  className={cn('absolute top-0.5 right-0.5 size-7 rounded-md px-0 text-muted-foreground opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 hover:bg-foreground/10 pointer-coarse:size-10 pointer-coarse:opacity-100', split.blocked && '[&_svg]:opacity-45')}>
                  <Columns2 className="size-4" />
                </Button>}
              </li>
            );
          })}
        </ul>
        {!found.length && <p role="status" className="px-2.5 py-2 text-sm text-muted-foreground">{wanted ? 'No file has that name.' : 'No other files yet.'}</p>}
      </div>
      {!wanted && <>
        <div aria-hidden="true" className="mx-2.5 my-1.25 h-px shrink-0 bg-border" />
        <button type="button" data-list-stop onClick={onSeeAll} className="flex min-h-8 shrink-0 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.25 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent pointer-coarse:min-h-11">
          <Folder aria-hidden="true" className="size-4.25" />See all {files.length} files
        </button>
      </>}
    </div>
  );
}

/** The files of the Project that have no tab. */
export function OtherFiles({ onPick, onSeeAll, split, ...list }: OtherFilesListProps) {
  const [open, setOpen] = useState(false);
  const label = `${list.rest.length} other ${list.rest.length === 1 ? 'file' : 'files'} in ${list.projectName}`;
  const closeAnd = <T extends unknown[]>(action: (...args: T) => void) => (...args: T) => { setOpen(false); action(...args); };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<CapsuleButton size="bar-icon" aria-label={label} title={label} />}><ChevronDown /></PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} aria-label="Other files" initialFocus={false} className="flex w-80 flex-col p-1.25">
        <OtherFilesList {...list} onPick={closeAnd(onPick)} onSeeAll={closeAnd(onSeeAll)}
          split={split && { ...split, onSplit: file => { if (!split.blocked) setOpen(false); split.onSplit(file); } }} />
      </PopoverContent>
    </Popover>
  );
}
