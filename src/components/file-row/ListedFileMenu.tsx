import type { ReactElement, ReactNode } from 'react';
import { Ellipsis } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { FileAction } from '@/hooks/useFileActions';
import { cn } from '@/lib/utils';
import { FileActionItems } from './FileActionItems';

interface ListedFileMenuProps { name: string; actions: readonly FileAction[] }

/** The "⋯" of a file in a list. It is beside the button that opens the file, never inside it. */
export function ListedFileMenu({ name, actions, className }: ListedFileMenuProps & { className?: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-sm" className={cn('text-foreground', className)} aria-label={`File actions: ${name}`} title="File actions" />}>
        <Ellipsis className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52"><FileActionItems menu="dropdown" name={name} actions={actions} /></DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A right click, or a long press on a touch screen, opens the same menu. `render` is the element of the file. */
export function ListedFileContextMenu({ name, actions, render, children }: ListedFileMenuProps & { render: ReactElement; children: ReactNode }) {
  return (
    <ContextMenu>
      <ContextMenuTrigger render={render}>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-52"><FileActionItems menu="context" name={name} actions={actions} /></ContextMenuContent>
    </ContextMenu>
  );
}
