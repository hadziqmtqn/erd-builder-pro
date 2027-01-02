const UNITS = ['KB', 'MB', 'GB', 'TB'];

/** "56 KB", "1.8 MB" or "192 MB". Binary units, so 1 GB is 1024 MB, as on the pricing page (CLD-010). */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  let value = bytes / 1024;
  let unit = 0;
  // What would be written as 1024 KB is 1 MB.
  while (Math.round(value) >= 1024 && unit < UNITS.length - 1) { value /= 1024; unit++; }
  return `${unit === 0 || value >= 10 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, '')} ${UNITS[unit]}`;
}
