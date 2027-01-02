import type { LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { FILE_TYPE_LOOK } from './file-type-look';

export type FileTypeKey = 'notes' | 'erd' | 'flowchart' | 'db-client' | 'drawings';

export interface FileTypeConfig {
  value: FileTypeKey;
  label: string;
  icon: LucideIcon;
  /** Cloud plan capability; DB Client is Desktop/CLI only. */
  capability: 'notes' | 'erd_builder' | 'flowcharts' | 'desktop_only' | 'drawings';
}

/** Order of the Project tabs and the New file cards (COL-008). */
export const FILE_TYPES: FileTypeConfig[] = [
  { value: 'notes', label: 'Notes', icon: FILE_TYPE_LOOK.notes.icon, capability: 'notes' },
  { value: 'erd', label: 'ERD Builder', icon: FILE_TYPE_LOOK.erd.icon, capability: 'erd_builder' },
  { value: 'flowchart', label: 'Flowchart', icon: FILE_TYPE_LOOK.flowchart.icon, capability: 'flowcharts' },
  { value: 'db-client', label: 'DB Client', icon: FILE_TYPE_LOOK['db-client'].icon, capability: 'desktop_only' },
  { value: 'drawings', label: 'Drawings', icon: FILE_TYPE_LOOK.drawings.icon, capability: 'drawings' },
];

/** Locks a feature only inside a Cloud Team whose plan does not include it; the backend still enforces it. */
export function cloudFeatureLock(
  user: any,
  activeTeam: { capabilities?: Record<string, boolean> } | null | undefined,
  activeTeamId: string | null,
  teamsAvailable: boolean,
) {
  const capabilities = user?.isSso && activeTeamId && teamsAvailable ? activeTeam?.capabilities || {} : null;
  return (capability: string) => capabilities !== null && capabilities[capability] !== true;
}

export function openCloudPricing(ssoPortalUrl?: string | null) {
  if (!ssoPortalUrl) return;
  try {
    window.location.assign(new URL('/pricing#cloud-saas', ssoPortalUrl).toString());
  } catch {
    // Ignore malformed deployment configuration.
  }
}

// Set by AppLayout so data hooks without the user can still link quota errors to pricing.
let cloudPricingPortalUrl: string | null = null;
export function setCloudPricingPortal(ssoPortalUrl?: string | null) {
  cloudPricingPortalUrl = ssoPortalUrl ?? null;
}

/** A refused create; file and storage quota errors (CLD-010) get a "View Cloud plans" action (BUG-029). */
export function toastCreateError(error: { error?: string; code?: string } | null, fallback: string) {
  const isQuota = typeof error?.code === 'string' && error.code.endsWith('_QUOTA_EXCEEDED');
  const portal = cloudPricingPortalUrl;
  toast.error(error?.error || fallback, isQuota && portal
    ? { action: { label: 'View Cloud plans', onClick: () => openCloudPricing(portal) } }
    : undefined);
}

/** `?workspace=` value of the virtual Project that lists files without a Project. */
export const UNASSIGNED_PROJECT = 'unassigned';
