import { Search } from 'lucide-react';
import { Kbd } from '@/components/ui/kbd';
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from '@/components/ui/sidebar';
import { SEARCH_SHORTCUT, shortcutLabel } from '@/lib/shortcuts';

/** Opens Search from the sidebar. A sidebar that lies over the page makes room for it. */
export function SearchButton({ onOpen }: { onOpen: () => void }) {
  const { preview, setOpenMobile } = useSidebar();
  const shortcut = shortcutLabel(SEARCH_SHORTCUT);
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton onClick={() => { setOpenMobile(false); preview.close(); onOpen(); }} aria-label="Search" aria-haspopup="dialog" tooltip={`Search (${shortcut})`}
          className="rounded-full bg-muted text-muted-foreground">
          <Search aria-hidden="true" />
          <span className="flex-1">Search</span>
          <Kbd className="dark:bg-muted/50">{shortcut}</Kbd>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
