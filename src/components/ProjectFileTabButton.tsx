import type { ElementType } from 'react';
import { Columns2 } from 'lucide-react';
import { toast } from 'sonner';
import { useFilePanes } from '@/contexts/FilePanesContext';
import { paneKey, type PaneFile } from '@/lib/file-panes';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';
import { ButtonGroup } from './ui/button-group';

/** Why a file cannot open in split view yet, or null when it can (ERD-007.4). */
export function splitBlockedReason(narrow: boolean, alone: boolean, isActive: boolean, openCount: number) {
  if (narrow) return 'Split view needs a wider window, at least 1024 pixels';
  if (alone) return 'Split view needs at least 2 files in this Project';
  if (isActive && openCount < 2) return "This file is open. Use the split button on another file's tab to show it beside this one";
  return null;
}

export function ProjectFileTabButton({ file, title, feature, icon: Icon, active, alone = false, onSelect }: {
  file: PaneFile | null; title: string; feature: string; icon: ElementType; active: boolean; alone?: boolean; onSelect: () => void;
}) {
  const panes = useFilePanes();
  const isOpen = file && panes?.files.some(open => paneKey(open) === paneKey(file));
  const isActive = panes?.files.length ? !!isOpen : active;
  // On a narrow window the button stays and says why split view is not available, instead of disappearing.
  const showSplit = Boolean(panes?.canSplit && file);
  const inSplit = Boolean(isOpen && panes?.files.length === 2);
  const blocked = panes && !inSplit ? splitBlockedReason(!panes.desktop, alone, isActive, panes.files.length) : null;
  const splitLabel = blocked ?? (inSplit ? `Close split view: ${title}` : `Open in split view: ${title}`);
  return <ButtonGroup aria-label={title} className="group/tab">
    {/* One click opens or closes split view. The two buttons share one shape; a short inset line divides them instead of a full border.
        With a mouse the split button shows only while the tab is hovered or focused (owner, 11 December 2026); its space is kept
        so the tabs do not move. It stays shown while the file is in split view, and on touch screens, which have no hover. */}
    <Button variant={isActive ? 'default' : 'outline'} size="sm" aria-current={isActive ? 'page' : undefined} data-state={isActive ? 'active' : 'inactive'} onClick={onSelect}
      className={cn('max-w-44', isActive ? 'border-primary' : 'border-input', showSplit && 'border-r-0')}
      title={`${feature}: ${title}`}>
      <Icon data-icon="inline-start" /><span className="truncate">{title}</span>
    </Button>
    {showSplit && file && <Button variant={isActive ? 'default' : 'outline'} size="icon-sm"
      className={cn('relative before:pointer-events-none before:absolute before:inset-y-1.5 before:left-0 before:w-px before:rounded-full',
        isActive ? 'border-primary before:bg-primary-foreground/25' : 'border-input before:bg-border dark:before:bg-foreground/15',
        !inSplit && 'pointer-fine:not-group-hover/tab:not-group-focus-within/tab:before:opacity-0 pointer-fine:not-group-hover/tab:not-group-focus-within/tab:[&_svg]:opacity-0 transition-opacity',
        blocked && 'cursor-not-allowed [&_svg]:opacity-40')}
      aria-label={splitLabel} title={splitLabel} aria-pressed={inSplit} aria-disabled={blocked ? true : undefined}
      onClick={() => {
        // A tooltip does not show on touch, so a tap on a blocked button says why in a toast.
        if (blocked) { toast(blocked); return; }
        if (!panes) return;
        if (inSplit) panes.close(file); else panes.open(file);
      }}>
      <Columns2 />
    </Button>}
  </ButtonGroup>;
}
