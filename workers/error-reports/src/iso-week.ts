const DAY_MS = 86_400_000;

/** The ISO 8601 week of this moment in UTC, such as 2026-W53. It sorts as text. */
export function isoWeek(date: Date): string {
  // A week belongs to the year that holds its Thursday, so 1 January can still be in week 52 or 53.
  const daysToThursday = 4 - (date.getUTCDay() || 7);
  const thursday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + daysToThursday));
  const year = thursday.getUTCFullYear();
  const dayOfYear = (thursday.getTime() - Date.UTC(year, 0, 1)) / DAY_MS;
  return `${year}-W${String(Math.floor(dayOfYear / 7) + 1).padStart(2, '0')}`;
}

export function weeksBefore(date: Date, weeks: number): Date {
  return new Date(date.getTime() - weeks * 7 * DAY_MS);
}
