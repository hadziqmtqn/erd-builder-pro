import { apiFetch } from '@/lib/api'

/** A file of a Project as `GET /api/projects/:id/files` returns it: outside the Trash, no production-database ERDs. */
export type ProjectFile = {
  type: 'notes' | 'erd' | 'flowchart' | 'drawings' | 'db-client'
  uid: string
  title: string
  createdAt?: string
}

const PROJECT_FILES_CACHE_MS = 30_000
const projectFilesCache = new Map<string, { expiresAt: number; files: ProjectFile[] }>()
const projectFilesRequests = new Map<string, Promise<{ files: ProjectFile[] }>>()

/** The files of one Project for a signed-in user, shared by the file tabs and the Notes preview picker. */
export async function loadProjectFiles(projectId: string | number, userId: string | number) {
  const projectKey = String(projectId)
  const cacheKey = `${userId}:${projectKey}`
  const cached = projectFilesCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return cached
  const pending = projectFilesRequests.get(cacheKey)
  if (pending) return pending

  const request = apiFetch(`/api/projects/${encodeURIComponent(projectKey)}/files`)
  .then(async response => {
    if (!response.ok) throw new Error('Failed to load project files')
    const json = await response.json()
    const data = { files: Array.isArray(json.data) ? json.data as ProjectFile[] : [] }
    projectFilesCache.set(cacheKey, { ...data, expiresAt: Date.now() + PROJECT_FILES_CACHE_MS })
    return data
  }).finally(() => projectFilesRequests.delete(cacheKey))
  projectFilesRequests.set(cacheKey, request)
  return request
}
