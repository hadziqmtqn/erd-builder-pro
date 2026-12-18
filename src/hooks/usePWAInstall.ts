import { useState, useEffect, useCallback } from 'react';

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [isInstallable, setIsInstallable] = useState(false);

  useEffect(() => {
    const handleBeforeInstallPrompt = (e: any) => {
      // Prevent the mini-infobar from appearing on mobile
      e.preventDefault();
      // Stash the event so it can be triggered later.
      setDeferredPrompt(e);
      // Update UI notify the user they can install the PWA
      setIsInstallable(true);
    };

    const handleAppInstalled = () => {
      // Clear the deferredPrompt so it can be garbage collected
      setDeferredPrompt(null);
      setIsInstallable(false);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const installApp = useCallback(async () => {
    if (!deferredPrompt) return;

    // Show the install prompt
    deferredPrompt.prompt();

    // Wait for the user to respond to the prompt
    const { outcome } = await deferredPrompt.userChoice;

    // We've used the prompt, and can't use it again, throw it away
    setDeferredPrompt(null);
    setIsInstallable(false);
  }, [deferredPrompt]);

  return { isInstallable, installApp };
}

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem'>;
const VISITS_KEY = 'pwa-install-visits';
const VISIT_COUNTED_KEY = 'pwa-install-visit-counted';
const OFFERED_KEY = 'pwa-install-offered';

/**
 * Whether to offer installing the app now (ERD-007.6): never on the first visit, once from the second visit on.
 * A visit is a browser session; the count and the offer are kept in localStorage.
 */
export function shouldOfferInstall(local: KeyValueStore, session: KeyValueStore): boolean {
  try {
    let visits = Number(local.getItem(VISITS_KEY)) || 0;
    if (!session.getItem(VISIT_COUNTED_KEY)) {
      visits += 1;
      local.setItem(VISITS_KEY, String(visits));
      session.setItem(VISIT_COUNTED_KEY, '1');
    }
    if (visits < 2 || local.getItem(OFFERED_KEY)) return false;
    local.setItem(OFFERED_KEY, '1');
    return true;
  } catch {
    return false;
  }
}
