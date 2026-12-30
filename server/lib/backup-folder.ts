import os from "node:os";
import path from "node:path";

// Characters that a backup folder never needs. Only Windows separates folders with a backslash.
const REFUSED = /[`$;<>|&"\x00-\x1f]/;
const REFUSED_ON_UNIX = /\\/;
const REFUSED_ON_WINDOWS = /%/;

/** The absolute path of the backup folder that a user typed. A relative one is in the home folder. */
export function resolveBackupFolder(folder: string): string {
  const windows = process.platform === "win32";
  if (REFUSED.test(folder) || (windows ? REFUSED_ON_WINDOWS : REFUSED_ON_UNIX).test(folder)) {
    throw new Error("Folder path contains invalid characters");
  }
  const paths = windows ? path.win32 : path.posix;
  return paths.isAbsolute(folder) ? paths.normalize(folder) : paths.resolve(os.homedir(), folder);
}
