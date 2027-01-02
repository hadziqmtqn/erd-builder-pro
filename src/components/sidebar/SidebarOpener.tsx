import { PanelLeft } from 'lucide-react';
import { CapsuleButton } from '@/components/ui/capsule';
import { useSidebar } from '@/components/ui/sidebar';

/** The sidebar icon of the top bar. Hovering it shows a closed sidebar for a moment, a click opens it. */
export function SidebarOpener() {
  const { open, isMobile, openMobile, preview, previewState, toggleSidebar } = useSidebar();
  const isOpen = isMobile ? openMobile : open || previewState === 'held';
  const label = isOpen ? 'Close sidebar' : 'Open sidebar';
  return (
    <CapsuleButton size="bar-icon" className="aria-expanded:bg-transparent aria-expanded:hover:bg-muted [&_svg]:size-4.5" aria-label={label} title={label} aria-expanded={isOpen} onClick={toggleSidebar}
      onPointerEnter={event => { if (event.pointerType === 'mouse' && !open) preview.enterIcon(); }} onPointerLeave={preview.leave}>
      <PanelLeft />
    </CapsuleButton>
  );
}
