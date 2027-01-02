import type { Edge, Node } from '@xyflow/react';
import type { Entity } from '@/types';
import type { AllExportFormat } from './sql-generator-all';
import {
  generateGoravelMigration, generateGoravelModel, generateLaravelMigration, generateLaravelModel, generateMySQL, generatePostgreSQL,
  generatePrisma, generateTypeScript, generateZod,
} from './sql-generator';

export type ExportFormat = AllExportFormat | 'dbml';
export type CodeLanguage = 'sql' | 'php' | 'go' | 'typescript';

export interface ExportFormatInfo {
  id: ExportFormat;
  label: string;
  extension: string;
  language: CodeLanguage;
  /** One file for the whole schema. Otherwise each table gets its own file, and the download is a .zip. */
  isSingleFile: boolean;
}

/** Every format of the one Format list, in its groups. SQL comes first, so that is what Export opens with. */
export const EXPORT_FORMAT_GROUPS: { label: string; formats: ExportFormatInfo[] }[] = [
  { label: 'SQL', formats: [
    { id: 'mysql', label: 'MySQL', extension: 'sql', language: 'sql', isSingleFile: true },
    { id: 'postgresql', label: 'PostgreSQL', extension: 'sql', language: 'sql', isSingleFile: true },
  ] },
  { label: 'Code', formats: [
    { id: 'laravel_migration', label: 'Laravel', extension: 'php', language: 'php', isSingleFile: false },
    { id: 'laravel_model', label: 'Laravel model', extension: 'php', language: 'php', isSingleFile: false },
    { id: 'goravel_migration', label: 'Goravel', extension: 'go', language: 'go', isSingleFile: false },
    { id: 'goravel', label: 'Goravel model', extension: 'go', language: 'go', isSingleFile: false },
    { id: 'prisma', label: 'Prisma', extension: 'prisma', language: 'typescript', isSingleFile: true },
    { id: 'typescript', label: 'TypeScript', extension: 'ts', language: 'typescript', isSingleFile: false },
    { id: 'zod', label: 'TypeScript, Zod', extension: 'ts', language: 'typescript', isSingleFile: false },
  ] },
  { label: 'Diagram', formats: [{ id: 'dbml', label: 'DBML', extension: 'dbml', language: 'sql', isSingleFile: true }] },
];

const FORMATS = EXPORT_FORMAT_GROUPS.flatMap(group => group.formats);
export const exportFormat = (id: string): ExportFormatInfo => FORMATS.find(format => format.id === id) ?? FORMATS[0];

const TABLE_GENERATORS: Record<AllExportFormat, (entity: Entity) => string> = {
  mysql: generateMySQL, postgresql: generatePostgreSQL,
  laravel_migration: generateLaravelMigration, laravel_model: generateLaravelModel,
  goravel: generateGoravelModel, goravel_migration: generateGoravelMigration,
  typescript: generateTypeScript, zod: generateZod, prisma: generatePrisma,
};
/** The code of one table. DBML of a table needs the canvas converter, so its caller makes that. */
export const tableCode = (format: AllExportFormat, entity: Entity): string => TABLE_GENERATORS[format](entity);

/** `Skema toko` → `skema-toko`. Letters of any language stay. */
export const downloadName = (name: string): string =>
  name.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'untitled';

export const exportFileName = (name: string, format: ExportFormatInfo): string =>
  `${downloadName(name)}.${format.isSingleFile ? format.extension : 'zip'}`;

const STORAGE_KEY = 'erd-export-formats';
const MAX_REMEMBERED = 100;
type Remembered = [uid: string, format: string][];

const readRemembered = (): Remembered => {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(stored) ? stored.filter(entry => Array.isArray(entry) && entry.length === 2) : [];
  } catch {
    return [];
  }
};

/** The format that this browser used last for a file. */
export const rememberedFormat = (uid: string): ExportFormat => exportFormat(readRemembered().find(([file]) => file === uid)?.[1] ?? '').id;

export function rememberFormat(uid: string, format: ExportFormat): void {
  const files: Remembered = [[uid, format], ...readRemembered().filter(([file]) => file !== uid)];
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(files.slice(0, MAX_REMEMBERED))); } catch { /* A full storage only costs the preference. */ }
}

export interface ExportCanvas { nodes: Node<Entity>[]; edges: Edge[] }
