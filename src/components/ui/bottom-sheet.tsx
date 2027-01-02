import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';

/** A list that comes up from the bottom of a phone: what a menu or a popover is on a larger screen. */
export function BottomSheet({ open, onOpenChange, title, children, className }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; children: ReactNode; className?: string;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" showCloseButton={false} className={cn('max-h-[85dvh] gap-0 p-2 pb-5', className)}>
        <span aria-hidden="true" className="mx-auto mt-0.5 mb-2 h-1 w-9 shrink-0 rounded-full bg-border" />
        <SheetTitle className="sr-only">{title}</SheetTitle>
        <div className="min-h-0 overflow-y-auto">{children}</div>
      </SheetContent>
    </Sheet>
  );
}

export const BottomSheetLabel = ({ children }: { children: ReactNode }) => <p className="truncate px-3 pt-1.5 pb-0.75 text-xs font-semibold text-muted-foreground">{children}</p>;
export const BottomSheetLine = () => <div aria-hidden="true" className="mx-3 my-2 h-px bg-border" />;

export function BottomSheetItem({ icon: Icon, iconClassName, children, end, isDestructive, disabled, onClick }: {
  icon: LucideIcon; iconClassName?: string; children: ReactNode; end?: ReactNode; isDestructive?: boolean; disabled?: boolean; onClick?: () => void;
}) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}
      className={cn('flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 text-left text-base outline-none hover:bg-accent focus-visible:bg-accent disabled:opacity-50', isDestructive && 'text-destructive hover:bg-destructive/10 focus-visible:bg-destructive/10')}>
      <Icon aria-hidden="true" className={cn('size-4.25 shrink-0', iconClassName)} /><span className="min-w-0 flex-1 truncate">{children}</span>{end}
    </button>
  );
}
