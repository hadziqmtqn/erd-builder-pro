/**
 * The files the Notes "Open preview" picker offers (BUG-160). A note opened from a link or after a reload has empty
 * in-memory lists, so the Project's files are loaded the way the file tabs load them, then merged with the files in
 * memory so one created in this session still shows. Trash and production-database ERDs are never offered.
 */
import { listGuestProjectFiles } from './guest-files'
import { loadProjectFiles, type ProjectFile } from './project-files'

export type CompanionType = 'erd' | 'flowchart' | 'drawing'
export type CompanionFile = { uid: string; title: string }

const PROJECT_FILE_TYPE = { erd: 'erd', flowchart: 'flowchart', drawing: 'drawings' } as const satisfies Record<CompanionType, ProjectFile['type']>

const isProductionDiagram = (file: any) => (file.source_type ?? file.sourceType) === 'production_db'
const toCompanionFile = (file: any): CompanionFile => ({ uid: String(file.uid ?? file.id), title: file.name || file.title || 'Untitled' })

/** Files of one type in memory that belong to the Project, outside the Trash. */
export function inMemoryCompanionFiles(type: CompanionType, projectId: string | number | null | undefined, files: any[]): CompanionFile[] {
  const wanted = projectId == null ? '' : String(projectId)
  return files
    .filter(file => !file.is_deleted && !file.isDeleted && String(file.project_id ?? file.projectId ?? '') === wanted)
    .filter(file => type !== 'erd' || !isProductionDiagram(file))
    .map(toCompanionFile)
}

/** The loaded list first, then files only in memory; an in-memory title wins because it may have just been renamed. */
export function mergeCompanionFiles(loaded: CompanionFile[], inMemory: CompanionFile[]): CompanionFile[] {
  const merged = new Map(loaded.map(file => [file.uid, file]))
  for (const file of inMemory) merged.set(file.uid, file)
  return [...merged.values()]
}

/** A signed-in user's files of one type in the Project, from `GET /api/projects/:id/files`. */
export async function loadSignedInCompanionFiles(type: CompanionType, projectId: string | number | null | undefined, userId: string | number): Promise<CompanionFile[]> {
  if (projectId == null) return []
  const { files } = await loadProjectFiles(projectId, userId)
  return files.filter(file => file.type === PROJECT_FILE_TYPE[type]).map(toCompanionFile)
}

/** A guest's files of one type in the Project, from IndexedDB. */
export async function loadGuestCompanionFiles(type: CompanionType, projectId: string | number | null | undefined): Promise<CompanionFile[]> {
  const files = await listGuestProjectFiles(PROJECT_FILE_TYPE[type], projectId)
  return files.filter(file => type !== 'erd' || !isProductionDiagram(file)).map(toCompanionFile)
}
