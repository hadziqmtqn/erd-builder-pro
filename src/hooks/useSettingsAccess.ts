import { useMemo } from 'react';
import { isInstalledApp } from '@/lib/api';
import type { SettingsAccess } from '@/lib/settings-pages';
import { useAuth } from './useAuth';

/** What the person who is signed in can do in Settings. */
export function useSettingsAccess(): SettingsAccess {
  const { isGuest, user } = useAuth();
  const isSso = Boolean(user?.isSso);
  const isDesktopApp = isInstalledApp();
  // SSO Cloud never grants local administration, including when viewed in Tauri.
  const isSuperAdmin = !isSso && (isDesktopApp || Boolean(user?.isSuperAdmin || user?.is_super_admin));
  return useMemo(() => ({ isGuest, isSso, isDesktopApp, isSuperAdmin }), [isGuest, isSso, isDesktopApp, isSuperAdmin]);
}
