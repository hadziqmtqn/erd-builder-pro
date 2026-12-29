import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isNewerGlibc, neededGlibc } from './check-linux-glibc.mjs';

const script = fileURLToPath(new URL('./check-linux-glibc.mjs', import.meta.url));

const READELF_OUTPUT = `
Version definition section '.gnu.version_d' contains 2 entries:
 Addr: 0x0000000000000b18  Offset: 0x00000b18  Link: 5 (.dynstr)
  000000: Rev: 1  Flags: BASE  Index: 1  Cnt: 1  Name: libexample.so.1
  0x001c: Rev: 1  Flags: none  Index: 2  Cnt: 1  Name: GLIBC_2.44

Version needs section '.gnu.version_r' contains 2 entries:
 Addr: 0x0000000000000b70  Offset: 0x00000b70  Link: 5 (.dynstr)
  000000: Version: 1  File: libm.so.6  Cnt: 1
  0x0010:   Name: GLIBC_2.43  Flags: none  Version: 9
  0x0020: Version: 1  File: libc.so.6  Cnt: 4
  0x0030:   Name: GLIBC_ABI_DT_RELR  Flags: none  Version: 8
  0x0040:   Name: GLIBC_2.2.5  Flags: none  Version: 7
  0x0050:   Name: GLIBC_PRIVATE  Flags: none  Version: 6
  0x0060:   Name: GCC_3.0  Flags: none  Version: 5
`;

describe('neededGlibc', () => {
  it('reads what a file needs, not what it defines or needs from other libraries', () => {
    expect(neededGlibc(READELF_OUTPUT)).toEqual(['2.43', 'ABI_DT_RELR', '2.2.5']);
  });
});

describe('isNewerGlibc', () => {
  it.each([
    ['2.43', '2.39', true],
    ['2.40', '2.39', true],
    ['2.39', '2.39', false],
    ['2.4', '2.39', false],
    ['2.2.5', '2.39', false],
    ['ABI_DT_RELR', '2.39', false],
    ['ABI_DT_RELR', '2.35', true],
    ['ABI_GNU2_TLS', '2.39', true],
  ])('%s with limit %s: %s', (name, limit, expected) => {
    expect(isNewerGlibc(name, limit)).toBe(expected);
  });
});

// The shell of the test machine stands in for the app: every x86-64 program needs at least glibc 2.2.5.
describe.runIf(process.platform === 'linux')('check-linux-glibc.mjs', () => {
  let folder: string;
  let deb: string;
  let appImage: string;

  const check = (...args: string[]) => {
    const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
    return { status: result.status, output: result.stdout + result.stderr };
  };

  beforeAll(() => {
    folder = mkdtempSync(path.join(tmpdir(), 'check-glibc-test-'));
    const root = path.join(folder, 'root');
    mkdirSync(path.join(root, 'usr/lib/My App'), { recursive: true });
    mkdirSync(path.join(root, 'DEBIAN'));
    copyFileSync('/bin/sh', path.join(root, 'usr/lib/My App/node'));
    writeFileSync(path.join(root, 'usr/lib/My App/index.js'), 'not a program');
    writeFileSync(path.join(root, 'DEBIAN/control'), 'Package: my-app\nVersion: 1.0\nArchitecture: all\nMaintainer: Test <test@example.com>\nDescription: Test\n');
    deb = path.join(folder, 'My App.deb');
    execFileSync('dpkg-deb', ['--build', root, deb], { stdio: 'ignore' });

    appImage = path.join(folder, 'My App.AppImage');
    writeFileSync(appImage, `#!/bin/sh\n[ "$1" = --appimage-extract ] && cp -r '${root}' squashfs-root\n`);
    chmodSync(appImage, 0o755);
  });

  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  it('passes bundles whose programs start on the limit', () => {
    const { status, output } = check('99.0', appImage, deb);
    expect(output).toContain('My App.AppImage: all 1 programs and libraries start on glibc 99.0.');
    expect(output).toContain('My App.deb: all 1 programs and libraries start on glibc 99.0.');
    expect(status).toBe(0);
  });

  it('fails and names the file in each bundle that needs a newer glibc', () => {
    const { status, output } = check('2.1', appImage, deb);
    expect(output).toContain('::error::My App.AppImage does not start on glibc 2.1: 1 of 1 programs');
    expect(output).toContain('::error::My App.deb does not start on glibc 2.1: 1 of 1 programs');
    expect(output).toMatch(/ {2}squashfs-root\/usr\/lib\/My App\/node needs GLIBC_2\./);
    expect(status).toBe(1);
  });

  it('fails when a bundle is missing, holds no program, or no limit is given', () => {
    const empty = path.join(folder, 'empty');
    mkdirSync(empty);
    expect(check('99.0', deb, path.join(folder, '*.AppImage')).status).toBe(1);
    expect(check('99.0', empty)).toEqual({ status: 1, output: expect.stringContaining('has no program or library to check') });
    expect(check('', deb).status).toBe(1);
    expect(check('99.0').status).toBe(1);
  });
});
