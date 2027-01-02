import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXPORT_FORMAT_GROUPS, downloadName, exportFileName, exportFormat, rememberFormat, rememberedFormat } from './export-formats';

const stored = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) });
beforeEach(() => stored.clear());
afterAll(() => vi.unstubAllGlobals());

describe('export formats', () => {
  it('opens with SQL and lists exactly the formats of the design', () => {
    expect(EXPORT_FORMAT_GROUPS[0].formats[0].id).toBe('mysql');
    expect(EXPORT_FORMAT_GROUPS.flatMap(group => group.formats.map(format => format.label))).toEqual([
      'MySQL', 'PostgreSQL', 'Laravel', 'Goravel', 'Prisma', 'TypeScript', 'DBML',
    ]);
  });

  it('names the download after the file', () => {
    expect(exportFileName('Skema toko', exportFormat('mysql'))).toBe('skema-toko.sql');
    expect(exportFileName('Skema toko', exportFormat('laravel_migration'))).toBe('skema-toko.zip');
    expect(downloadName('  ../Skéma_toko (v2)! ')).toBe('skéma-toko-v2');
    expect(downloadName('***')).toBe('untitled');
  });

  it('remembers the format of each file', () => {
    expect(rememberedFormat('a')).toBe('mysql');
    rememberFormat('a', 'dbml');
    rememberFormat('b', 'prisma');
    expect(rememberedFormat('a')).toBe('dbml');
    expect(rememberedFormat('b')).toBe('prisma');
  });

  it('ignores what it cannot read', () => {
    localStorage.setItem('erd-export-formats', '{broken');
    expect(rememberedFormat('a')).toBe('mysql');
    for (const format of ['gone', 'zod']) {
      localStorage.setItem('erd-export-formats', JSON.stringify([['a', format]]));
      expect(rememberedFormat('a')).toBe('mysql');
    }
  });

  it('keeps a limited number of files', () => {
    for (let index = 0; index < 120; index += 1) rememberFormat(`file-${index}`, 'dbml');
    expect(JSON.parse(localStorage.getItem('erd-export-formats')!)).toHaveLength(100);
    expect(rememberedFormat('file-119')).toBe('dbml');
  });
});
