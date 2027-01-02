import type { ElementType } from 'react';
import { Columns2 } from 'lucide-react';
import { toast } from 'sonner';
import { useFilePanes } from '@/contexts/FilePanesContext';
import { paneKey, type PaneFile } from '@/lib/file-panes';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';
import { ButtonGroup } from './ui/button-group';

/** Why a file cannot open in split view yet, or null when it can (ERD-007.4). */
export function splitBlockedReason(narrow: boolean, alone: boolean) {
  if (narrow) return 'Split view needs a wider window, at least 1024 pixels';
  if (alone) return 'Split view needs at least 2 files in this Project';
  return null;
}

export function ProjectFileTabButton({ file, title, feature, icon: Icon, iconClassName, active, alone = false, onSelect }: {
  file: PaneFile | null; title: string; feature: string; icon: ElementType; iconClassName?: string; active: boolean; alone?: boolean; onSelect: () => void;
}) {
  const panes = useFilePanes();
  const isOpen = file && panes?.files.some(open => paneKey(open) === paneKey(file));
  const isActive = panes?.files.length ? !!isOpen : active;
  // An open file has no split button (owner, 11 December 2026): split view is closed from the pane's own close button.
  // On a narrow window the button stays and says why split view is not available, instead of disappearing.
  const showSplit = Boolean(panes?.canSplit && file && !isActive);
  const blocked = panes ? splitBlockedReason(!panes.desktop, alone) : null;
  const splitLabel = blocked ?? `Open in split view: ${title}`;
  // Tabs have no border, and an inactive tab has no fill of its own, so it sits flat on the bar (owner, 11 December 2026).
  // Hovering anywhere on the tab fills both halves as one shape.
  const fill = isActive ? '' : 'group-hover/tab:bg-muted group-hover/tab:text-foreground';
  return <ButtonGroup aria-label={title} className="group/tab shadow-none">
    {/* One click opens split view. With a mouse the split button shows only while the tab is hovered or focused; its space
        is kept so the tabs do not move. Touch screens have no hover, so there it always shows. */}
    <Button variant={isActive ? 'secondary' : 'ghost'} size="sm" aria-current={isActive ? 'page' : undefined} data-state={isActive ? 'active' : 'inactive'} onClick={onSelect}
      className={cn('max-w-44', fill, showSplit && 'border-r-0 pr-1')} title={`${feature}: ${title}`}>
      <Icon data-icon="inline-start" className={iconClassName} /><span className="truncate">{title}</span>
    </Button>
    {showSplit && file && <Button variant="ghost" size="icon-sm"
      className={cn(fill, 'relative w-6 transition-opacity before:pointer-events-none before:absolute before:inset-y-1.5 before:left-0 before:w-px before:rounded-full before:bg-border dark:before:bg-foreground/15',
        'pointer-fine:not-group-hover/tab:not-group-focus-within/tab:before:opacity-0 pointer-fine:not-group-hover/tab:not-group-focus-within/tab:[&_svg]:opacity-0',
        blocked && 'cursor-not-allowed [&_svg]:opacity-40')}
      aria-label={splitLabel} title={splitLabel} aria-disabled={blocked ? true : undefined}
      onClick={() => {
        // A tooltip does not show on touch, so a tap on a blocked button says why in a toast.
        if (blocked) { toast(blocked); return; }
        panes?.open(file);
      }}>
      <Columns2 />
    </Button>}
  </ButtonGroup>;
}
