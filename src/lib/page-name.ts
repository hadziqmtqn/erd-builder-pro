const TABLES: Record<string, string> = { notes: 'Notes', erd: 'ERD Builder', 'db-client': 'DB Client', drawings: 'Drawings', flowchart: 'Flowcharts' };

/** What the top bar calls a page. Empty for a page that is only known by its own heading. */
export function pageName(path: string, { featureLabel, breadcrumbLabel, projectName }: { featureLabel: string; breadcrumbLabel?: string | null; projectName?: string | null }): string {
  if (path === '/') return 'Dashboard';
  const [, section, rest = ''] = path.split('/');
  if (section === 'table') return TABLES[rest] ?? (rest || 'Files');
  if (section === 'trash') return 'Trash';
  if (section === 'library') return 'Library';
  if (section === 'teams') return breadcrumbLabel || 'Team management';
  if (section === 'projects') return projectName || '';
  return breadcrumbLabel || featureLabel;
}
