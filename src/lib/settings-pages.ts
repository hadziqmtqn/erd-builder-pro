import {
  ArrowDownUp, Brain, Database, Folder, Gauge, HardDrive, History, Keyboard, KeyRound, ListChecks, Palette, ServerCog, Sparkles,
  User, UsersRound, type LucideIcon,
} from 'lucide-react';

/** Who is asking. It only decides what is shown: the server checks the pages for administrators again when they are used. */
export interface SettingsAccess {
  isGuest: boolean;
  isSso: boolean;
  isDesktopApp: boolean;
  isSuperAdmin: boolean;
}
export interface SettingsPage {
  id: string;
  label: string;
  icon: LucideIcon;
  /** What people may call it. Search finds the page by these words too. */
  words: string;
}
export interface SettingsSection { label: string; pages: SettingsPage[] }

const PAGES = {
  account: { label: 'Account', icon: User, words: 'profile name email photo password' },
  appearance: { label: 'Appearance', icon: Palette, words: 'theme dark light color' },
  storage: { label: 'Storage', icon: HardDrive, words: 'images uploads bucket' },
  usage: { label: 'Usage', icon: Gauge, words: 'quota limits' },
  'ai-config': { label: 'AI Configuration', icon: Sparkles, words: 'assistant api keys openai anthropic gemini model provider' },
  license: { label: 'Application License', icon: KeyRound, words: 'plan activate' },
  'mcp-server': { label: 'MCP Integration', icon: ServerCog, words: 'ai agents claude codex connect' },
  'ai-rules': { label: 'AI Rules', icon: ListChecks, words: 'assistant' },
  'ai-prompts': { label: 'System Prompts', icon: Brain, words: 'assistant ai' },
  keymap: { label: 'Keymap', icon: Keyboard, words: 'shortcuts keyboard' },
  'import-export': { label: 'Import & Export Data', icon: ArrowDownUp, words: 'json download move' },
  backups: { label: 'Database Backup', icon: Database, words: 'restore copy' },
  changelog: { label: "What's New", icon: History, words: 'version update release changelog' },
} satisfies Record<string, Omit<SettingsPage, 'id'>>;

const section = (label: string, pages: Partial<Record<keyof typeof PAGES, boolean>>): SettingsSection => ({
  label, pages: (Object.keys(pages) as (keyof typeof PAGES)[]).filter(id => pages[id]).map(id => ({ id, ...PAGES[id] })),
});

/** The pages of Settings that this person has, for its menu and for Search. */
export function settingsSections({ isGuest, isSso, isDesktopApp, isSuperAdmin }: SettingsAccess): SettingsSection[] {
  if (isGuest) return [section('General', { appearance: true }), section('More', { keymap: true, changelog: true })];
  return [
    section('General', { account: !isSso, appearance: true, storage: isDesktopApp && !isSso, usage: isSso }),
    section('Feature', { 'ai-config': isSuperAdmin, license: isSuperAdmin && !isDesktopApp, 'mcp-server': true, 'ai-rules': true, 'ai-prompts': true }),
    section('More', { keymap: true, 'import-export': isSuperAdmin, backups: isSuperAdmin, changelog: true }),
  ];
}

/** Pages of their own in the menu "Instance Administration", only for the SuperAdmin of a Self-host server. */
export const INSTANCE_PAGES = [
  { path: '/team-workspaces', label: 'Team', icon: Folder, words: 'members role invite workspaces' },
  { path: '/users', label: 'Users', icon: UsersRound, words: 'members role invite accounts' },
] as const;
