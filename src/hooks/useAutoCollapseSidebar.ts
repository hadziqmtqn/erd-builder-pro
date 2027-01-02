import { useEffect, useRef, useState } from 'react';

/** Under this width a fixed sidebar leaves too little room for a file. */
const NARROW_WINDOW = '(max-width: 1279px)';
const isNarrow = () => window.matchMedia(NARROW_WINDOW).matches;

/**
 * Controlled open state for the sidebar: it starts closed on a narrow window and follows the window when it
 * crosses that width. Opening or closing it by hand is never undone until the window crosses the width again.
 */
export function useAutoCollapseSidebar() {
  const [open, setOpen] = useState(() => typeof window === 'undefined' || !isNarrow());

  useEffect(() => {
    const query = window.matchMedia(NARROW_WINDOW);
    const onChange = (event: MediaQueryListEvent) => setOpen(!event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  return { open, onOpenChange: setOpen };
}

/** Two open files need the width: the sidebar closes for them, and returns afterwards if it was open before. In between it is the user's. */
export function useSidebarInSplitView(isSplit: boolean, { open, setOpen }: { open: boolean; setOpen: (open: boolean) => void }) {
  const latest = useRef({ open, setOpen });
  latest.current = { open, setOpen };
  useEffect(() => {
    if (!isSplit) return;
    const wasOpen = latest.current.open;
    latest.current.setOpen(false);
    return () => { if (wasOpen && !isNarrow()) latest.current.setOpen(true); };
  }, [isSplit]);
}
