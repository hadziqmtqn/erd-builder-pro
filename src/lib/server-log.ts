import type { StartFailure } from './start-failure';

const APP_ID = 'com.erdbuilderpro.app';

export type Os = 'macos' | 'windows' | 'linux';

export function osOf(userAgent: string): Os {
  if (/windows/i.test(userAgent)) return 'windows';
  return /mac/i.test(userAgent) ? 'macos' : 'linux';
}

/** The system the CLI runs on, which the page of its server names: the browser can be on another one, as with WSL. */
export function cliOs(): Os {
  const platform = (window as { ERD_CLI_PLATFORM?: string }).ERD_CLI_PLATFORM;
  if (!platform) return osOf(navigator.userAgent);
  return platform === 'win32' ? 'windows' : platform === 'darwin' ? 'macos' : 'linux';
}

/** Where Tauri's `app_log_dir` is when the app itself cannot be asked. */
const DESKTOP_LOG_DIR: Record<Os, string> = {
  macos: `~/Library/Logs/${APP_ID}`,
  windows: `%LOCALAPPDATA%\\${APP_ID}\\logs`,
  linux: `~/.local/share/${APP_ID}/logs`,
};

const join = (dir: string, file: string) => `${dir.replace(/[\\/]+$/, '')}${dir.includes('\\') ? '\\' : '/'}${file}`;

/** `~` for the home directory, as every terminal and file manager on macOS and Linux reads it. Windows does not. */
function shortHome(path: string, home?: string): string {
  const root = home?.replace(/\/+$/, '');
  return root && path.startsWith(`${root}/`) ? `~${path.slice(root.length)}` : path;
}

/**
 * The Desktop app writes its own steps to `server-startup.log` and what its server prints to `server.log`, so a database
 * that the running server cannot open is only in the second one. `found` is what the app answers about its folders.
 */
export function desktopLogFile(os: Os, failure: StartFailure, found?: { logDir: string; home: string }): string {
  const file = failure === 'database' ? 'server.log' : 'server-startup.log';
  return join(found ? shortHome(found.logDir, found.home) : DESKTOP_LOG_DIR[os], file);
}

/** The CLI starts new files with every start: `.out.log` for what the server logs, `.err.log` for a crash. */
export const cliLogFile = (os: Os) => os === 'windows' ? '%USERPROFILE%\\.erdbpro\\logs\\server-*.log' : '~/.erdbpro/logs/server-*.log';
