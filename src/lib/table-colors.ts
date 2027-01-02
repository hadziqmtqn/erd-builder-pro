/** The colors a table can have. The last one is the color of a new table. */
export const TABLE_COLORS: { name: string; value: string }[] = [
  { name: 'Indigo', value: '#6366f1' },
  { name: 'Violet', value: '#8b5cf6' },
  { name: 'Pink', value: '#ec4899' },
  { name: 'Blue', value: '#3b82f6' },
  { name: 'Green', value: '#10b981' },
  { name: 'Amber', value: '#f59e0b' },
  { name: 'Red', value: '#ef4444' },
  { name: 'Gray', value: '#6b7280' },
];

/** The colors to choose from, with the one the table has now when it came from somewhere else. An older file can have a table without a color. */
export const colorChoices = (current: string | null | undefined) => !current || TABLE_COLORS.some(({ value }) => value === current.toLowerCase())
  ? TABLE_COLORS
  : [...TABLE_COLORS, { name: 'Its own color', value: current }];
