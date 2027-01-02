import { memo, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { Eye, Link2, Loader2, Search, Sparkles } from 'lucide-react';
import { AppearanceButton } from '@/components/AppearancePopover';
import { Badge } from '@/components/ui/badge';
import { Capsule, CapsuleButton, CapsuleLine } from '@/components/ui/capsule';
import { Kbd } from '@/components/ui/kbd';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { SidebarOpener } from '@/components/sidebar/SidebarOpener';
import type { AssistantToggle } from '@/contexts/PageToolsContext';
import { copyText } from '@/lib/clipboard';
import { FILE_TYPE_LOOK } from '@/lib/file-type-look';
import { notify } from '@/lib/notify';
import { pageName } from '@/lib/page-name';
import { cn } from '@/lib/utils';
import type { AppView } from '@/types';

interface MainHeaderProps {
  /** The address of the file in use; in split view that is not the one of the page. */
  documentPath?: string;
  featureLabel: string;
  breadcrumbLabel?: string | null;
  projectName?: string | null;
  /** Discussions of the file in use (COL-004). */
  discussions?: ReactNode;
  /** The notification bell (NOT-001.2) on a phone; on larger screens it is in the sidebar. */
  notificationBell?: ReactNode;
  /** Shows the Search icon of a phone; on larger screens Search is in the sidebar. */
  onOpenSearch?: () => void;
  tabsRef?: (element: HTMLDivElement | null) => void;
  /** Left out where AI Chat is not available. */
  assistant?: AssistantToggle;
}

const FILE_PAGE = /^\/(notes|diagrams|drawings|flowcharts|db-client)\/[^/]+$/;
/** These have a row of their own, which is their only bar on a phone. */
const HAS_FILE_ROW = /^\/(notes|diagrams|drawings|flowcharts)\/[^/]+$/;

/** The top bar: capsules that float over the page. It only holds what belongs to the whole window; the row of a file has the rest. */
export const MainHeader = memo(({ documentPath, featureLabel, breadcrumbLabel, projectName, discussions, notificationBell, onOpenSearch, tabsRef, assistant }: MainHeaderProps) => {
  const location = useLocation();
  const path = documentPath ?? location.pathname;
  const isFilePage = FILE_PAGE.test(path);
  const name = pageName(path, { featureLabel, breadcrumbLabel, projectName });
  return (
    <header data-top-bar className={cn('pointer-events-none relative z-12 flex shrink-0 items-center gap-2 px-3 pt-3 pb-2',
      'max-md:pointer-events-auto max-md:h-14 max-md:border-b max-md:bg-pane max-md:p-2 max-md:[&_[data-slot=capsule]]:border-transparent max-md:[&_[data-slot=capsule]]:bg-transparent max-md:[&_[data-slot=capsule]]:shadow-none',
      (HAS_FILE_ROW.test(path) || path === '/trash') && 'max-md:hidden')}>
      <Capsule className={cn(!isFilePage && 'shrink')}>
        <SidebarOpener />
        {!isFilePage && name && <><CapsuleLine /><span className="truncate px-2 text-sm font-medium max-md:px-1 max-md:text-base">{name}</span></>}
      </Capsule>
      <div ref={tabsRef} className={isFilePage ? 'flex min-w-0 flex-1 items-center gap-2' : 'hidden'} />
      {!isFilePage && <span className="flex-1" />}
      {onOpenSearch && <CapsuleButton size="bar-icon" aria-label="Search" aria-haspopup="dialog" className="pointer-events-auto -mr-2 md:hidden" onClick={onOpenSearch}><Search /></CapsuleButton>}
      {/* On a phone only the Dashboard and the pages beside it have this bar, with the bell at its end. */}
      {notificationBell && <span className="pointer-events-auto contents">{notificationBell}</span>}
      <Capsule className="empty:hidden">
        {discussions}
        {assistant && <AIAssistantButton {...assistant} />}
      </Capsule>
      <AppearanceButton />
    </header>
  );
});
MainHeader.displayName = 'MainHeader';

/** The AI toggle of the top bar; its shortcut sits in the tooltip (COL-009), which also opens on keyboard focus. */
export function AIAssistantButton({ open, answering, onToggle, shortcut }: AssistantToggle) {
  return (
    <Tooltip>
      <TooltipTrigger render={<CapsuleButton onClick={onToggle} aria-pressed={open} aria-keyshortcuts={shortcut.ariaKeyShortcuts} />}>
        <Sparkles />
        {/* sr-only rather than hidden: this text is the name of the button on narrow screens. */}
        <span className="max-lg:sr-only"><span className="sr-only">AI </span>Assistant</span>
        {answering && !open && (
          <span title="AI is still answering" className="text-primary">
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            <span className="sr-only">AI is still answering</span>
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent side="bottom">AI Assistant <Kbd>{shortcut.label}</Kbd></TooltipContent>
    </Tooltip>
  );
}

/** The top bar of a page that was opened with a public link (BUG-142): what file it is, and the link itself. */
export function PublicHeader({ name, view }: { name?: string | null; view: AppView }) {
  const { icon: Icon, color } = FILE_TYPE_LOOK[view as keyof typeof FILE_TYPE_LOOK] ?? FILE_TYPE_LOOK.erd;
  const copyLink = async () => {
    if (await copyText(window.location.href)) notify.success('Link copied');
    else notify.error('The link was not copied', { description: 'Your browser did not allow it.' });
  };
  return (
    <header data-top-bar className="pointer-events-none relative z-12 flex shrink-0 items-center gap-2 px-3 pt-3 pb-2">
      <Capsule className="shrink gap-2 pr-3 pl-2">
        <img src="/favicon.svg" alt="ERD Builder Pro" className="size-6.5 shrink-0 rounded-md" /><CapsuleLine />
        <Icon aria-hidden="true" className={cn('size-4 shrink-0', color)} />
        <h1 title={name ?? undefined} className="truncate text-sm font-medium">{name || 'Shared file'}</h1>
        <Badge variant="outline" className="gap-1"><Eye aria-hidden="true" />View only</Badge>
      </Capsule>
      <span className="flex-1" />
      <Capsule><CapsuleButton onClick={() => void copyLink()} aria-label="Copy link"><Link2 /><span className="max-md:sr-only">Copy link</span></CapsuleButton></Capsule>
      <AppearanceButton />
    </header>
  );
}
