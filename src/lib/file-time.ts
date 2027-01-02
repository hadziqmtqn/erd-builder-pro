import { differenceInCalendarDays, differenceInMinutes, format, isSameYear } from 'date-fns';

/** When a file changed, short enough for the end of a row: "5 min ago", "Yesterday", "24 Dec", "24 Dec 2026". */
export function shortFileTime(value: string | undefined, now = new Date()): string {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  const minutes = differenceInMinutes(now, date);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const days = differenceInCalendarDays(now, date);
  if (days <= 0) return `${Math.floor(minutes / 60)} h ago`;
  if (days === 1) return 'Yesterday';
  return format(date, isSameYear(date, now) ? 'd MMM' : 'd MMM yyyy');
}
