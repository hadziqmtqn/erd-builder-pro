import type { LucideIcon } from 'lucide-react';
import { nameRank } from '../../shared/name-match';
import type { FileTypeKey } from './file-types';

export const SEARCH_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'erd', label: 'ERD' },
  { value: 'notes', label: 'Notes' },
  { value: 'flowchart', label: 'Flowcharts' },
  { value: 'drawings', label: 'Drawings' },
  { value: 'workspace', label: 'Projects' },
] as const;
export type SearchFilter = typeof SEARCH_FILTERS[number]['value'];

export interface SearchItem {
  key: string;
  name: string;
  icon: LucideIcon;
  /** The color of a file type. Everything else has a muted icon. */
  iconColor?: string;
  detail: string;
  time?: string;
  /** Other words for the same thing. They count from the second letter. */
  words?: string;
  /** Left out for the file in use: Search only closes, and the focus goes back to where it was. */
  open?: () => void;
  /** Left out when it cannot be opened beside the file in use. */
  openBeside?: () => void;
}
export interface SearchFile extends SearchItem { type: FileTypeKey; isOpen: boolean }
export interface SearchGroup { title: string; items: SearchItem[] }

/** Each list starts with what changed last. */
export interface SearchSources {
  files: SearchFile[];
  tables: SearchItem[];
  tablesTitle: string;
  projects: SearchItem[];
  settings: SearchItem[];
  create: SearchItem[];
}

const MAX = { files: 6, recentOfType: 8, tables: 5, settings: 4, createFirst: 2 } as const;
const OTHER_WORD = 3;

function rankOf({ name, words }: SearchItem, query: string): number {
  const rank = nameRank(name, query);
  if (rank >= 0 || query.length < 2) return rank;
  return words?.split(' ').some(word => word.startsWith(query.toLowerCase())) ? OTHER_WORD : -1;
}

/** What fits, the best first. Equally good ones keep their order. */
function best<T extends SearchItem>(items: T[], query: string): T[] {
  return items.map(item => ({ item, rank: rankOf(item, query) })).filter(({ rank }) => rank >= 0)
    .sort((a, b) => a.rank - b.rank).map(({ item }) => item);
}

/** What Search shows, in the order of the list. Without a query these are the files that changed last, except those that are open. */
export function searchGroups(query: string, filter: SearchFilter, sources: SearchSources): SearchGroup[] {
  const find = <T extends SearchItem>(items: T[], max = items.length) => best(items, query).slice(0, max);
  const recent = sources.files.filter(file => !file.isOpen);
  let groups: SearchGroup[];
  if (filter === 'workspace') groups = [{ title: 'Projects', items: query ? find(sources.projects) : sources.projects }];
  else if (filter !== 'all') {
    groups = [query
      ? { title: 'Files', items: find(sources.files.filter(file => file.type === filter)) }
      : { title: 'Recent', items: recent.filter(file => file.type === filter).slice(0, MAX.recentOfType) }];
  } else if (query) {
    groups = [
      { title: 'Files', items: find(sources.files, MAX.files) },
      { title: sources.tablesTitle, items: find(sources.tables, MAX.tables) },
      { title: 'Projects', items: find(sources.projects) },
      { title: 'Settings', items: find(sources.settings, MAX.settings) },
      { title: 'Create', items: find(sources.create) },
    ];
  } else {
    groups = [
      { title: 'Recent', items: recent.slice(0, MAX.files) },
      { title: 'Create', items: sources.create.slice(0, MAX.createFirst) },
    ];
  }
  return groups.filter(group => group.items.length > 0);
}
