/** The element of the app-wide right panel (`RightChatSidebar`), for whatever has to stay clear of it (BUG-210). */
let panel: HTMLElement | null = null;
const listeners = new Set<() => void>();

export const getRightPanel = () => panel;

/** The panel's ref callback. */
export function setRightPanel(element: HTMLElement | null) {
  if (element === panel) return;
  panel = element;
  listeners.forEach(listener => listener());
}

export function subscribeRightPanel(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
