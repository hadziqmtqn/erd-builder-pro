import { describe, expect, it } from 'vitest';
import { settingsSections, type SettingsAccess } from './settings-pages';

const pages = (access: Partial<SettingsAccess>) => settingsSections({ isGuest: false, isSso: false, isDesktopApp: false, isSuperAdmin: false, ...access })
  .flatMap(section => section.pages.map(page => page.id));

describe('settingsSections (ERD-014.14)', () => {
  it.each([
    ['a user of a Self-host server', {}, ['account', 'appearance', 'mcp-server', 'ai-rules', 'ai-prompts', 'keymap', 'changelog']],
    ['its SuperAdmin', { isSuperAdmin: true }, ['account', 'appearance', 'ai-config', 'license', 'mcp-server', 'ai-rules', 'ai-prompts', 'keymap', 'import-export', 'backups', 'changelog']],
    ['the user of an installed app', { isSuperAdmin: true, isDesktopApp: true }, ['account', 'appearance', 'storage', 'ai-config', 'mcp-server', 'ai-rules', 'ai-prompts', 'keymap', 'import-export', 'backups', 'changelog']],
    ['a Cloud user', { isSso: true }, ['appearance', 'usage', 'mcp-server', 'ai-rules', 'ai-prompts', 'keymap', 'changelog']],
    ['a Guest', { isGuest: true }, ['appearance', 'keymap', 'changelog']],
  ])('has the pages of %s', (_who, access, expected) => {
    expect(pages(access)).toEqual(expected);
  });
});
