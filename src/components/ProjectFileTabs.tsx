import { useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ProjectTabsContext } from '@/contexts/ProjectTabsContext'
import { useFilePanes } from '@/contexts/FilePanesContext'
import { projectPath } from '@/hooks/useFileActions'
import { createdPaneFile, createInFilePane, paneKey } from '@/lib/file-panes'
import { isTrashed, trashVersion, useTrashVersion } from '@/lib/trashed-files'
import { useWorkspace } from '@/providers/WorkspaceProvider'
import { apiFetch } from '@/lib/api'
import { copyText } from '@/lib/clipboard'
import { splitBlockedReason } from '@/lib/file-tabs'
import { rememberFiles } from '@/lib/known-files'
import { localPersistence } from '@/lib/localPersistence'
import { notify } from '@/lib/notify'
import { markFileUsed } from '@/lib/recent-files'
import { FileTabBar } from './file-tabs/FileTabBar'
import { ProjectFileSheets } from './file-tabs/ProjectFileSheets'
import { NEW_FILE_NAME, type NewFileType, type ProjectTab } from './file-tabs/types'

type FeatureTab = 'notes' | 'erd' | 'flowchart' | 'drawings' | 'db-client'

const ROUTES: Record<FeatureTab, string> = { notes: '/notes', erd: '/diagrams', 'db-client': '/db-client', flowchart: '/flowcharts', drawings: '/drawings' }
const PATH_LABELS: Record<FeatureTab, string> = { notes: 'Notes', erd: 'ERD Builder', 'db-client': 'DB Client', flowchart: 'Flowcharts', drawings: 'Drawings' }

const getFileName = (file: any) => file.title || file.name || 'Untitled'
const getFileUid = (file: any) => file.uid || file.id
const getCreatedTime = (file: WorkspaceFile) => new Date(file.createdAt || 0).getTime()
const WORKSPACE_TABS_CACHE_MS = 30_000
export type WorkspaceFile = { type: FeatureTab; uid: string; title: string; createdAt?: string; updatedAt?: string }
const workspaceTabsCache = new Map<string, { expiresAt: number; files: WorkspaceFile[] }>()
const workspaceTabsRequests = new Map<string, Promise<{ files: WorkspaceFile[] }>>()

const toWorkspaceFile = (file: any, type: FeatureTab): WorkspaceFile | null => {
  const uid = file?.uid ?? file?.id
  if (uid == null) return null
  const changed = file.updated_at ?? file.updatedAt
  return {
    type,
    uid: String(uid),
    title: getFileName(file),
    createdAt: file.created_at ?? file.createdAt,
    ...(changed ? { updatedAt: changed } : {}),
  }
}

export function collectProjectFiles(
  projectId: string | number,
  sources: Pick<ReturnType<typeof useWorkspace>, 'notes' | 'diagrams' | 'flowcharts' | 'drawings'>,
): WorkspaceFile[] {
  const belongsToProject = (file: any) => !file.is_deleted
    && !file.isDeleted
    && String(file.project_id ?? file.projectId) === String(projectId)
  const mapFiles = (files: any[], type: FeatureTab) => files
    .filter(belongsToProject)
    .map(file => toWorkspaceFile(file, type))
    .filter((file): file is WorkspaceFile => file !== null)

  return [
    ...mapFiles(sources.notes, 'notes'),
    ...mapFiles(sources.diagrams.filter(file => (file.source_type ?? file.sourceType) !== 'production_db'), 'erd'),
    ...mapFiles(sources.flowcharts, 'flowchart'),
    ...mapFiles(sources.drawings, 'drawings'),
  ]
}

export function mergeProjectFiles(...groups: WorkspaceFile[][]): WorkspaceFile[] {
  const files = new Map<string, WorkspaceFile>()
  for (const file of groups.flat()) {
    const key = `${file.type}-${file.uid}`
    // A file that is still loading does not know when it was created, and its tab must not move for that moment.
    files.set(key, { ...file, createdAt: file.createdAt ?? files.get(key)?.createdAt })
  }
  return [...files.values()].sort((a, b) => getCreatedTime(a) - getCreatedTime(b) || a.uid.localeCompare(b.uid))
}

async function loadWorkspaceTabs(projectId: string | number, userId: string | number) {
  const projectKey = String(projectId)
  // A list from before the last change of the Trash is too old.
  const cacheKey = `${userId}:${projectKey}:${trashVersion()}`
  const cached = workspaceTabsCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return cached
  const pending = workspaceTabsRequests.get(cacheKey)
  if (pending) return pending

  const request = apiFetch(`/api/projects/${encodeURIComponent(projectKey)}/files`)
  .then(async response => {
    if (!response.ok) throw new Error('Failed to load project files')
    const json = await response.json()
    const rows: any[] = Array.isArray(json.data) ? json.data : []
    const data = { files: rows.map(row => toWorkspaceFile(row, row.type)).filter((file): file is WorkspaceFile => file !== null) }
    workspaceTabsCache.set(cacheKey, { ...data, expiresAt: Date.now() + WORKSPACE_TABS_CACHE_MS })
    return data
  }).finally(() => workspaceTabsRequests.delete(cacheKey))
  workspaceTabsRequests.set(cacheKey, request)
  return request
}

interface Props {
  currentView: FeatureTab
  currentFile?: any
  host?: boolean
}

export function ProjectFileTabs({ currentView, currentFile, host = false }: Props) {
  const tabsTarget = useContext(ProjectTabsContext)
  const panes = useFilePanes()
  const [isCreating, setIsCreating] = useState(false)
  const [workspaceResult, setWorkspaceResult] = useState<{ projectKey: string; files: WorkspaceFile[] }>({
    projectKey: '', files: [],
  })
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()

  const trashCount = useTrashVersion()
  const workspace = useWorkspace()
  const {
    user, isGuest, isPublicView, isOnline, projects,
    activeProjectId, notes, diagrams, drawings, flowcharts,
    activeDiagram, activeNote, activeDrawing, activeFlowchart,
    activeDiagramId, activeNoteUid, activeDrawingId, activeFlowchartId,
    handleDiagramSelect, updateDiagram, updateNote, updateDrawing, updateFlowchart,
    handleSidebarDiagramCreate, handleSidebarNoteCreate,
    handleSidebarDrawingCreate, handleSidebarFlowchartCreate,
  } = workspace

  const activeFile = currentFile ?? (currentView === 'notes'
    ? activeNote
    : currentView === 'erd'
      ? activeDiagram
      : currentView === 'flowchart'
        ? activeFlowchart
        : activeDrawing)

  const projectId = useMemo((): string | number | null => {
    // A public link shows one file, not the Project it belongs to (BUG-142).
    if (isPublicView) return null
    return activeFile?.project_id ?? activeFile?.projectId
      ?? (activeProjectId && activeProjectId !== 'all' ? activeProjectId : searchParams.get('pid'))
  }, [isPublicView, activeProjectId, activeFile, searchParams])

  const projectKey = projectId == null ? '' : String(projectId)
  const workspaceFiles = workspaceResult.projectKey === projectKey ? workspaceResult.files : []
  const localProjectFiles = useMemo(
    () => projectId ? collectProjectFiles(projectId, { notes, diagrams, drawings, flowcharts }) : [],
    [projectId, notes, diagrams, drawings, flowcharts],
  )

  useEffect(() => {
    if (!projectId) {
      setWorkspaceResult({ projectKey: '', files: [] })
      return
    }
    if (!isGuest && user?.id == null) return

    let cancelled = false
    const requestedProjectKey = String(projectId)
    const loadFiles = async () => {
      try {
        let files: WorkspaceFile[]
        if (isGuest) {
          const [notes, diagrams, flowcharts, drawings] = await Promise.all([
            localPersistence.getAllResources('notes'),
            localPersistence.getAllResources('erd'),
            localPersistence.getAllResources('flowchart'),
            localPersistence.getAllResources('drawings'),
          ])
          files = collectProjectFiles(projectId, { notes, diagrams, flowcharts, drawings })
        } else {
          const workspaceTabs = await loadWorkspaceTabs(projectId, user!.id)
          files = workspaceTabs.files
        }
        if (!cancelled) {
          setWorkspaceResult({ projectKey: requestedProjectKey, files })
        }
      } catch {
        if (!cancelled) {
          setWorkspaceResult({ projectKey: requestedProjectKey, files: [] })
        }
      }
    }

    loadFiles()
    return () => { cancelled = true }
  }, [projectId, isGuest, user?.id, trashCount])

  const projectFiles = useMemo((): ProjectTab[] => {
    if (!projectId) return []
    const activeEntry = activeFile ? toWorkspaceFile(activeFile, currentView) : null
    const entries = activeEntry ? [activeEntry] : []
    // The name of a file that is still loading may not be known yet; the one of a list is better then.
    const isNamed = Boolean(activeFile?.title || activeFile?.name)
    const isLeft = (file: WorkspaceFile) => !isTrashed(`${file.type}:${file.uid}`)
    return mergeProjectFiles(isNamed ? [] : entries, workspaceFiles.filter(isLeft), localProjectFiles.filter(isLeft), isNamed ? entries : []).map(({ type, uid, title, updatedAt }) => ({
      key: `${type}:${uid}`, type, uid, title, updatedAt,
      pane: type === 'db-client' ? null : { type, uid, title, projectId: String(projectId) },
    }))
  }, [projectId, workspaceFiles, localProjectFiles, currentView, activeFile, trashCount])

  const activeUid = currentFile ? getFileUid(currentFile) : currentView === 'notes'
    ? activeNoteUid
    : currentView === 'erd'
      ? activeDiagram?.uid || activeDiagramId
      : currentView === 'flowchart'
        ? activeFlowchart?.uid || activeFlowchartId
        : activeDrawing?.uid || activeDrawingId
  const activeKey = panes?.files.length ? panes.focused : `${currentView}:${activeUid}`
  const open = panes?.files.length ? panes.files.map(paneKey) : [activeKey]
  const isShown = Boolean(projectId) && (host || !panes)

  useEffect(() => { if (isShown && activeUid) markFileUsed(activeKey) }, [isShown, activeKey, activeUid])
  // The row of a file can then show its name before its content is there.
  useEffect(() => {
    if (!isShown) return
    for (const { type, uid, title } of projectFiles) if (type !== 'db-client') rememberFiles(type, [{ uid, title, project_id: projectId }])
  }, [isShown, projectFiles, projectId])

  const select = (file: ProjectTab) => {
    if (panes && file.pane) {
      panes.select(file.pane)
      return
    }
    if (file.type === 'erd') {
      void handleDiagramSelect(file.uid)
      return
    }
    navigate(`${ROUTES[file.type]}/${file.uid}?${new URLSearchParams({ pid: String(projectId) })}`)
  }

  const create = useCallback(async (type: NewFileType) => {
    if (isCreating || !projectId) return
    setIsCreating(true)
    try {
      const pid = String(projectId)
      const name = NEW_FILE_NAME[type]
      await createInFilePane(pid, options => {
        if (type === 'notes') return handleSidebarNoteCreate(name, pid, options)
        if (type === 'erd') return handleSidebarDiagramCreate(name, pid, options)
        if (type === 'flowchart') return handleSidebarFlowchartCreate(name, pid, options)
        return handleSidebarDrawingCreate(name, pid, options)
      }, record => createdPaneFile(type, record, pid))
    } finally {
      setIsCreating(false)
    }
  }, [isCreating, projectId, handleSidebarNoteCreate, handleSidebarDiagramCreate, handleSidebarFlowchartCreate, handleSidebarDrawingCreate])

  if (!isShown) return null

  const project = projects.find((item: any) => String(item.id) === String(projectId))
  const projectName = project?.name ?? 'this project'
  // Files that can open in split view; DB Client does not (ERD-007.4).
  const splitBlocked = panes?.canSplit ? splitBlockedReason(!panes.desktop, projectFiles.filter(file => file.pane).length < 2) : null
  const split = (file: ProjectTab) => {
    // A tooltip does not show on touch, so a tap on a blocked button says why.
    if (splitBlocked) notify.info(splitBlocked)
    else if (file.pane) panes?.open(file.pane)
  }
  const rename = (name: string) => {
    if (currentView === 'erd') void updateDiagram(activeFile.id, name)
    else if (currentView === 'notes') void updateNote(activeFile.uid ?? activeFile.id, name)
    else if (currentView === 'flowchart') void updateFlowchart(activeFile.uid ?? activeFile.id, name)
    else if (currentView === 'drawings') void updateDrawing(activeFile.uid ?? activeFile.id, name)
  }
  const canRename = currentView !== 'db-client' && isOnline && activeFile?.id != null && !workspace.isReadOnlyFile(activeFile)
  const copyPath = async (file: ProjectTab) => {
    if (await copyText(`${PATH_LABELS[file.type]} > ${projectName} > ${file.title}`)) notify.success('File path copied')
    else notify.error('The path was not copied', { description: 'Your browser did not allow it.' })
  }
  const onCreate = isOnline ? (type: NewFileType) => void create(type) : undefined
  const seeAll = () => navigate(projectPath(project))
  const isOpen = (file: ProjectTab) => open.includes(file.key)

  return <>
    {tabsTarget && createPortal(
      <FileTabBar files={projectFiles} open={open} active={activeKey} projectName={projectName} splitBlocked={splitBlocked} isCreating={isCreating}
        onSelect={select} onSplit={split} onRename={canRename ? rename : undefined} onCopyPath={file => void copyPath(file)} onCreate={onCreate} onSeeAll={seeAll} />,
      tabsTarget,
    )}
    <ProjectFileSheets projectName={projectName} files={projectFiles} isOpen={isOpen} onPick={select} onSeeAll={seeAll} onCreate={onCreate} />
  </>
}
