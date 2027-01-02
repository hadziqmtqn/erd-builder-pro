import { format } from 'date-fns';
import { formatBytes } from './storage-size';

export interface StorageAmounts { used_bytes: number; limit_bytes: number | null; document_bytes: number; asset_bytes: number }

/** What `GET /api/cloud/usage` answers for the active workspace. */
export interface Usage {
  scope: 'team' | 'user';
  team_name: string | null;
  /** Only a Manager gets it. */
  upgrade_url: string | null;
  storage: StorageAmounts & { unused_bytes: number; unused_count: number };
  ai: { included: false } | { included: true; used_credits: number; limit_credits: number; period_end: string | null };
}

/** "5 images" and "1 image". */
export const countOfImages = (count: number, kind = ''): string => `${count.toLocaleString('en-US')} ${kind}image${count === 1 ? '' : 's'}`;

/** "192 MB of 500 MB", or only what is used where the plan sets no limit. */
export const storageText = ({ used_bytes, limit_bytes }: StorageAmounts): string =>
  limit_bytes === null ? `${formatBytes(used_bytes)} used` : `${formatBytes(used_bytes)} of ${formatBytes(limit_bytes)}`;

/** How much is used, in words. It says "Full" or "None left" only when nothing is left. */
export function shareUsed(used: number, limit: number, whenFull: string): string {
  if (used >= limit) return whenFull;
  const percent = Math.floor((used / limit) * 100);
  return used > 0 && percent < 1 ? 'Less than 1% used' : `${percent}% used`;
}

const WARN_FROM = 0.8;

export interface StorageWarning { variant: 'warning' | 'destructive'; title: string; text: string }

/** From 80% on: what is left, what stops, and a way out that this person can take. */
export function storageWarning({ scope, upgrade_url, storage: { used_bytes, limit_bytes } }: Usage): StorageWarning | null {
  if (limit_bytes === null || used_bytes < limit_bytes * WARN_FROM) return null;
  const wayOut = upgrade_url ? '' : scope === 'team' ? 'Delete images you no longer use, or ask a Manager to upgrade the plan.' : 'Delete images and files you no longer use.';
  if (used_bytes >= limit_bytes) {
    return { variant: 'destructive', title: 'Storage is full', text: ['You can edit existing files, but not add files or images.', wayOut].filter(Boolean).join(' ') };
  }
  return {
    variant: 'warning', title: `Storage is almost full, ${formatBytes(limit_bytes - used_bytes)} left`,
    text: wayOut || 'When it is full, the team cannot add files or images. Existing files can still be edited.',
  };
}

/** The line below the AI credits. The month is a word, so nobody can read the date in two ways. */
export function creditsText({ scope, ai }: Usage): string {
  if (!ai.included) return scope === 'team' ? 'Your plan does not include the Assistant.' : 'Your Personal Workspace does not include the Assistant.';
  const end = ai.period_end ? new Date(ai.period_end) : null;
  const date = end && !Number.isNaN(end.getTime()) ? format(end, 'd MMMM yyyy') : null;
  if (ai.used_credits >= ai.limit_credits) return `${date ? `The Assistant works again on ${date}.` : 'The Assistant stops until the count starts over.'} Everything else keeps working.`;
  return `Each question to the Assistant uses 1 credit.${date ? ` The count starts over on ${date}.` : ''}`;
}
