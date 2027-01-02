import { setRightPanel } from '@/lib/right-panel';

interface RightChatSidebarProps {
  open: boolean;
  children: React.ReactNode;
}

/**
 * App-wide drawer for AI Chat, History and Repository (ERD-004).
 * It floats above the panes below the main header, so the layout behind it does not shrink.
 * What must stay clear of it, such as the schema preview bar, asks `useRightPanelInset` (BUG-210).
 * Only the explicit close button (or toggle) closes it. Closed, it is hidden rather than removed, so the
 * AI conversation inside keeps its place and any reply in progress (BUG-050).
 */
export function RightChatSidebar({ open, children }: RightChatSidebarProps) {
  return (
    <aside ref={setRightPanel} hidden={!open} className="fixed right-3 top-15.5 bottom-3 pointer-coarse:top-17.5 z-40 flex w-96 max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-float animate-in slide-in-from-right duration-200">
      {children}
    </aside>
  );
}
