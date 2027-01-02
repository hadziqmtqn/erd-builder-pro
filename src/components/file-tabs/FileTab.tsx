import { useLayoutEffect, useRef, useState } from 'react';
import { Columns2, Copy, Pencil } from 'lucide-react';
import { FileActionItems } from '@/components/file-row/FileActionItems';
import { Button } from '@/components/ui/button';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu';
import { Input } from '@/components/ui/input';
import { TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { FileAction } from '@/hooks/useFileActions';
import { FILE_TYPE_LOOK } from '@/lib/file-type-look';
import { cn } from '@/lib/utils';
import { FILE_KIND, type ProjectTab } from './types';

export interface FileTabProps {
  file: ProjectTab;
  width: number;
  isOpen: boolean;
  /** Why it cannot open beside the open file now; undefined when a file of this kind never can. */
  splitBlocked?: string | null;
  onSplit: () => void;
  /** Only for the file in use, and only when the user may rename it. */
  onRename?: (name: string) => void;
  onCopyPath: () => void;
  /** Null where files cannot be pinned. */
  pin: FileAction | null;
}

export function FileTab({ file, width, isOpen, splitBlocked, onSplit, onRename, onCopyPath, pin }: FileTabProps) {
  const [isRenaming, setIsRenaming] = useState(false);
  const { icon: Icon, color } = FILE_TYPE_LOOK[file.type];
  // An open file has no split button (owner, 11 December 2026): its row closes split view.
  const canSplit = splitBlocked !== undefined && !isOpen;
  const splitLabel = splitBlocked ?? 'Open in split view';
  const actions: (FileAction | null | false)[] = [
    canSplit && { key: 'split', label: 'Open in split view', icon: Columns2, disabled: Boolean(splitBlocked), onSelect: onSplit },
    pin,
    onRename && { key: 'rename', label: 'Rename', icon: Pencil, startsGroup: true, onSelect: () => setIsRenaming(true) },
    { key: 'path', label: 'Copy Path', icon: Copy, startsGroup: !onRename, onSelect: onCopyPath },
  ];
  return (
    <ContextMenu>
      <ContextMenuTrigger render={<div role="presentation" data-file-tab={file.key} data-open={isOpen || undefined} style={{ width }} />}
        className={cn('group/tab relative flex h-8.5 shrink-0 items-center rounded-full transition-colors pointer-coarse:h-11', isOpen ? 'bg-secondary text-secondary-foreground' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground')}>
        {isRenaming && onRename
          ? <RenameInput name={file.title} onDone={name => { setIsRenaming(false); if (name) onRename(name); }} />
          : <Tooltip>
            <TooltipTrigger render={<TabsTrigger value={file.key} onDoubleClick={() => { if (onRename) setIsRenaming(true); }} />}
              className={cn('h-full min-w-0 justify-start gap-1.5 rounded-full px-2.5 text-sm text-inherit group-data-[variant=line]/tabs-list:px-2.5 group-data-[variant=line]/tabs-list:data-active:bg-transparent',
                canSplit && 'tap-beside-action')}>
              <Icon aria-hidden="true" className={color} /><TabName name={file.title} width={width} hasSideButton={canSplit} />
            </TooltipTrigger>
            <TooltipContent side="bottom" align="start" sideOffset={8} className="flex-col items-start gap-0.5"><span className="break-words">{file.title}</span><span className="text-muted-foreground">{FILE_KIND[file.type]}</span></TooltipContent>
          </Tooltip>}
        {canSplit && <Tooltip>
          <TooltipTrigger aria-label={`${splitLabel}: ${file.title}`} aria-disabled={splitBlocked ? true : undefined} onClick={onSplit}
            render={<Button type="button" variant="ghost" />}
            className={cn('absolute right-0.5 size-7.5 rounded-full px-0 text-muted-foreground opacity-0 group-hover/tab:opacity-100 focus-visible:opacity-100 pointer-coarse:size-10 pointer-coarse:opacity-100', splitBlocked && '[&_svg]:opacity-45')}>
            <Columns2 className="size-4" />
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={8}>{splitLabel}</TooltipContent>
        </Tooltip>}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        <FileActionItems menu="context" name={file.title} actions={actions.filter((action): action is FileAction => Boolean(action))} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** A name that does not fit fades out at its end. Names often differ only there, so an ellipsis would hide more of them. */
function TabName({ name, width, hasSideButton }: { name: string; width: number; hasSideButton: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState<'never' | 'beside-button' | 'always'>('never');
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const room = element.clientWidth;
    setCut(element.scrollWidth > room ? 'always' : hasSideButton && element.scrollWidth > room - SIDE_BUTTON_ROOM ? 'beside-button' : 'never');
  }, [name, width, hasSideButton]);
  return (
    <span ref={ref} className={cn('min-w-0 flex-1 overflow-hidden text-left whitespace-nowrap',
      hasSideButton && 'group-hover/tab:mr-4.5 group-has-focus-visible/tab:mr-4.5 pointer-coarse:mr-7',
      cut === 'always' && 'fade-end', cut === 'beside-button' && 'group-hover/tab:fade-end group-has-focus-visible/tab:fade-end')}>{name}</span>
  );
}
const SIDE_BUTTON_ROOM = 18;

function RenameInput({ name, onDone }: { name: string; onDone: (name: string | null) => void }) {
  const isDone = useRef(false);
  const finish = (value: string | null) => {
    if (isDone.current) return;
    isDone.current = true;
    const next = value?.trim();
    onDone(next && next !== name ? next : null);
  };
  return (
    <Input aria-label="File name" autoFocus defaultValue={name} maxLength={255} className="h-8 w-full rounded-full px-3" onFocus={event => event.currentTarget.select()}
      onBlur={event => finish(event.currentTarget.value)}
      onKeyDown={event => {
        // The arrow keys belong to the text here, not to the tabs.
        event.stopPropagation();
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) finish(event.currentTarget.value);
        if (event.key === 'Escape') finish(null);
      }} />
  );
}
