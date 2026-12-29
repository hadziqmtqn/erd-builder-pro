#!/usr/bin/env node

/**
 * Fails the Linux build when a program or library in a bundle needs a newer glibc than the limit (BUG-220).
 *
 * An AppImage carries the libraries of the build machine but not its glibc. On an older system the app then
 * stops at once with "version `GLIBC_2.43' not found", and nothing in the build itself shows it.
 *
 * Usage: node scripts/check-linux-glibc.mjs <limit, such as 2.39> <AppImage, .deb, folder or file>...
 * Needs readelf, and dpkg-deb for a .deb.
 */

import { execFileSync } from 'node:child_process';
import { closeSync, lstatSync, mkdtempSync, openSync, readSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// glibc also marks some features with a name instead of a version. The other names came with 2.42 or later.
const FEATURE_VERSIONS = { ABI_DT_RELR: '2.36' };

const compareVersions = new Intl.Collator('en', { numeric: true }).compare;

/** The glibc versions that a file needs, from the output of `readelf --version-info`. */
export function neededGlibc(readelfOutput) {
  // Only a needed version has its flags after the name. PRIVATE says nothing about the version.
  return [...readelfOutput.matchAll(/Name: GLIBC_(\S+)\s+Flags:/g)].map(([, name]) => name).filter((name) => name !== 'PRIVATE');
}

export function isNewerGlibc(name, limit) {
  const version = FEATURE_VERSIONS[name] ?? name;
  return !/^\d/.test(version) || compareVersions(version, limit) > 0;
}

function isElf(file) {
  const start = Buffer.alloc(4);
  const handle = openSync(file, 'r');
  try {
    readSync(handle, start, 0, 4, 0);
  } finally {
    closeSync(handle);
  }
  return start.toString('latin1') === '\x7fELF';
}

function elfFiles(target) {
  const stat = lstatSync(target);
  if (stat.isDirectory()) return readdirSync(target).flatMap((name) => elfFiles(path.join(target, name)));
  return stat.isFile() && isElf(target) ? [target] : [];
}

function unpack(bundle, folder) {
  if (bundle.endsWith('.AppImage')) {
    execFileSync(path.resolve(bundle), ['--appimage-extract'], { cwd: folder, stdio: ['ignore', 'ignore', 'inherit'] });
  } else if (bundle.endsWith('.deb')) {
    execFileSync('dpkg-deb', ['--extract', bundle, folder]);
  }
}

function checkBundle(bundle, limit) {
  const folder = mkdtempSync(path.join(tmpdir(), 'check-glibc-'));
  try {
    // The AppImage itself is a program too.
    const files = elfFiles(bundle);
    unpack(bundle, folder);
    files.push(...elfFiles(folder));
    const tooNew = files.flatMap((file) => {
      const output = execFileSync('readelf', ['--version-info', '--wide', file], {
        encoding: 'utf8',
        env: { ...process.env, LC_ALL: 'C' },
        maxBuffer: 256 * 1024 * 1024,
      });
      const names = neededGlibc(output).filter((name) => isNewerGlibc(name, limit)).sort(compareVersions);
      const label = file.startsWith(folder) ? path.relative(folder, file) : file;
      return names.length ? [`${label} needs GLIBC_${names.join(', GLIBC_')}`] : [];
    });
    return { count: files.length, tooNew };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function main([limit, ...bundles]) {
  if (!/^\d+\.\d+$/.test(limit ?? '') || bundles.length === 0) {
    throw new Error('Usage: check-linux-glibc.mjs <limit, such as 2.39> <AppImage, .deb, folder or file>...');
  }
  for (const bundle of bundles) {
    const { count, tooNew } = checkBundle(bundle, limit);
    if (count === 0) throw new Error(`${bundle} has no program or library to check.`);
    if (tooNew.length === 0) {
      console.log(`${bundle}: all ${count} programs and libraries start on glibc ${limit}.`);
      continue;
    }
    process.exitCode = 1;
    console.error(
      `::error::${path.basename(bundle)} does not start on glibc ${limit}: ${tooNew.length} of ${count} programs and ` +
        'libraries need a newer one. Build on an older Ubuntu image (the matrix in .github/workflows/build.yml), ' +
        'or bundle an older version of these files.',
    );
    for (const line of tooNew) console.error(`  ${line}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`::error::The glibc check failed: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  }
}
