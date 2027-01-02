import * as React from 'react';
import { MoreHorizontal } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * The "⋯" of a row in the sidebar, beside the button of that row. With a mouse it shows while the row is used. A touch
 * screen has no such moment: there `onTouch` says whether the row always has it.
 */
export const SidebarRowAction = React.forwardRef<HTMLButtonElement, React.ComponentProps<'button'> & { onTouch: boolean }>(({ onTouch, className, ...props }, ref) => (
  <button ref={ref} type="button" data-row-action
    className={cn('absolute top-0.75 right-1 z-10 flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground opacity-0 group-hover/menu-item:opacity-100 hover:bg-sidebar-accent hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none aria-expanded:bg-sidebar-accent aria-expanded:text-foreground aria-expanded:opacity-100 pointer-coarse:top-0 pointer-coarse:right-0 pointer-coarse:size-11',
      onTouch ? 'pointer-coarse:opacity-100' : 'pointer-coarse:hidden', className)}
    {...props}>
    <MoreHorizontal className="size-4" />
  </button>
));
SidebarRowAction.displayName = 'SidebarRowAction';
