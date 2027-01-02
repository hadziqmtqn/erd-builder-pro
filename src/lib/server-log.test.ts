import { afterEach, describe, expect, it, vi } from 'vitest';
import { cliLogFile, cliOs, desktopLogFile, osOf } from './server-log';

const AGENTS = {
  macos: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0',
  linux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
} as const;

afterEach(() => vi.unstubAllGlobals());

describe('ERD-014.23 where the log of a failed start is', () => {
  it.each(Object.entries(AGENTS))('recognizes %s by its web view', (os, agent) => expect(osOf(agent)).toBe(os));

  it('names the folder that the Desktop app itself reports', () => {
    expect(desktopLogFile('macos', 'server', { logDir: '/Users/rani/Library/Logs/com.erdbuilderpro.app', home: '/Users/rani' }))
      .toBe('~/Library/Logs/com.erdbuilderpro.app/server-startup.log');
    expect(desktopLogFile('windows', 'server', { logDir: 'C:\\Users\\Rani\\AppData\\Local\\com.erdbuilderpro.app\\logs', home: 'C:\\Users\\Rani' }))
      .toBe('C:\\Users\\Rani\\AppData\\Local\\com.erdbuilderpro.app\\logs\\server-startup.log');
    expect(desktopLogFile('linux', 'server', { logDir: '/home/rani/.local/share/com.erdbuilderpro.app/logs', home: '/home/rani/' }))
      .toBe('~/.local/share/com.erdbuilderpro.app/logs/server-startup.log');
  });

  it('keeps a folder outside the home directory, also one that only starts like it', () => {
    expect(desktopLogFile('linux', 'server', { logDir: '/data/logs', home: '/home/rani' })).toBe('/data/logs/server-startup.log');
    expect(desktopLogFile('linux', 'server', { logDir: '/home/rani2/logs', home: '/home/rani' })).toBe('/home/rani2/logs/server-startup.log');
  });

  it('knows the usual folder of each system when the app cannot be asked', () => {
    expect(desktopLogFile('macos', 'server')).toBe('~/Library/Logs/com.erdbuilderpro.app/server-startup.log');
    expect(desktopLogFile('windows', 'server')).toBe('%LOCALAPPDATA%\\com.erdbuilderpro.app\\logs\\server-startup.log');
    expect(desktopLogFile('linux', 'server')).toBe('~/.local/share/com.erdbuilderpro.app/logs/server-startup.log');
  });

  it('names the log of the running server when that server cannot open its database', () => {
    expect(desktopLogFile('macos', 'database')).toBe('~/Library/Logs/com.erdbuilderpro.app/server.log');
  });

  it('follows the system of the CLI, not of the browser, which differs with WSL', () => {
    vi.stubGlobal('navigator', { userAgent: AGENTS.windows });
    const on = (platform?: string) => { vi.stubGlobal('window', { ERD_CLI_PLATFORM: platform }); return cliOs(); };
    expect(['linux', 'darwin', 'win32'].map(on)).toEqual(['linux', 'macos', 'windows']);
    expect(on()).toBe('windows');
  });

  it('covers both files of a CLI start, because the cause is in the one or the other', () => {
    expect(cliLogFile('macos')).toBe('~/.erdbpro/logs/server-*.log');
    expect(cliLogFile('linux')).toBe('~/.erdbpro/logs/server-*.log');
    expect(cliLogFile('windows')).toBe('%USERPROFILE%\\.erdbpro\\logs\\server-*.log');
  });
});
