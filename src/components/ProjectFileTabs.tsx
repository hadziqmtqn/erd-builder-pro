import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from './ui/tooltip'
import { createPortal } from 'react-dom'
import { ProjectTabsContext } from '@/contexts/ProjectTabsContext'
import { Popover, PopoverTrigger, PopoverContent } from './ui/popover'
import { Button } from './ui/button'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Check, ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useFilePanes } from '@/contexts/FilePanesContext'
import { createdPaneFile, createInFilePane, type PaneFile } from '@/lib/file-panes'
import { ProjectFileTabButton } from './ProjectFileTabButton'
import { useWorkspace } from '@/providers/WorkspaceProvider'
import { Input } from '@/components/ui/input'
import { apiFetch } from '@/lib/api'
import { localPersistence } from '@/lib/localPersistence'
import { cn } from '@/lib/utils'
import { FILE_TYPE_LOOK } from '@/lib/file-type-look'

type FeatureTab = 'notes' | 'erd' | 'flowchart' | 'drawings' | 'db-client'
type CreateFileType = Exclude<FeatureTab, 'db-client'>

const FEATURES: { id: FeatureTab; label: string; icon: React.ElementType; route: string }[] = [
  { id: 'notes', label: 'Notes', icon: FILE_TYPE_LOOK.notes.icon, route: '/notes' },
  { id: 'erd', label: 'ERD Builder', icon: FILE_TYPE_LOOK.erd.icon, route: '/diagrams' },
  { id: 'db-client', label: 'DB Client', icon: FILE_TYPE_LOOK['db-client'].icon, route: '/db-client' },
  { id: 'flowchart', label: 'Flowchart', icon: FILE_TYPE_LOOK.flowchart.icon, route: '/flowcharts' },
  { id: 'drawings', label: 'Drawings', icon: FILE_TYPE_LOOK.drawings.icon, route: '/drawings' },
]

const getFileName = (file: any) => file.title || file.name || 'Untitled'
const getFileUid = (file: any) => file.uid || file.id
const getCreatedTime = (file: any) => new Date(file.created_at || file.createdAt || 0).getTime()
const WORKSPACE_TABS_CACHE_MS = 30_000
export type WorkspaceFile = { type: FeatureTab; uid: string; title: string; createdAt?: string }
type ProjectFileTab = { file: any; type: FeatureTab }
const workspaceTabsCache = new Map<string, { expiresAt: number; files: WorkspaceFile[] }>()
const workspaceTabsRequests = new Map<string, Promise<{ files: WorkspaceFile[] }>>()

const toWorkspaceFile = (file: any, type: FeatureTab): WorkspaceFile | null => {
  const uid = file?.uid ?? file?.id
  if (uid == null) return null
  return {
    type,
    uid: String(uid),
    title: getFileName(file),
    createdAt: file.created_at ?? file.createdAt,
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
  return [...new Map(groups.flatMap(group => group.map(file => [`${file.type}-${file.uid}`, file] as const))).values()]
    .sort((a, b) => getCreatedTime(a) - getCreatedTime(b))
}

async function loadWorkspaceTabs(projectId: string | number, userId: string | number) {
  const projectKey = String(projectId)
  const cacheKey = `${userId}:${projectKey}`
  const cached = workspaceTabsCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return cached
  const pending = workspaceTabsRequests.get(cacheKey)
  if (pending) return pending

  const request = apiFetch(`/api/projects/${encodeURIComponent(projectKey)}/files`)
  .then(async response => {
    if (!response.ok) throw new Error('Failed to load project files')
    const json = await response.json()
    const data = { files: Array.isArray(json.data) ? json.data : [] }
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
  const [createOpen, setCreateOpen] = useState(false)
  const [createType, setCreateType] = useState<CreateFileType>('notes')
  const [newName, setNewName] = useState('')
  const [creating, setCreating] = useState(false)
  const [workspaceResult, setWorkspaceResult] = useState<{ projectKey: string; files: WorkspaceFile[] }>({
    projectKey: '', files: [],
  })
  const inputRef = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()

  const {
    user, isGuest, isPublicView,
    activeProjectId, notes, diagrams, drawings, flowcharts,
    activeDiagram, activeNote, activeDrawing, activeFlowchart,
    activeDiagramId, activeNoteUid, activeDrawingId, activeFlowchartId,
    handleDiagramSelect,
    handleSidebarDiagramCreate, handleSidebarNoteCreate,
    handleSidebarDrawingCreate, handleSidebarFlowchartCreate,
  } = useWorkspace()

  useEffect(() => {
    if (createOpen) setTimeout(() => inputRef.current?.focus(), 0)
  }, [createOpen, createType])

  const projectId = useMemo((): string | number | null => {
    // A public link shows one file, not the Project it belongs to (BUG-142).
    if (isPublicView) return null
    const activeFile = currentFile ?? (currentView === 'notes'
      ? activeNote
      : currentView === 'erd'
        ? activeDiagram
        : currentView === 'flowchart'
          ? activeFlowchart
          : activeDrawing)
    return activeFile?.project_id ?? activeFile?.projectId
      ?? (activeProjectId && activeProjectId !== 'all' ? activeProjectId : searchParams.get('pid'))
  }, [isPublicView, activeProjectId, activeNote, activeDiagram, activeFlowchart, activeDrawing, currentFile, currentView, searchParams])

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
  }, [projectId, isGuest, user?.id])

  const projectFiles = useMemo(() => {
    if (!projectId) return []
    const activeFile = currentFile ?? (currentView === 'notes'
      ? activeNote
      : currentView === 'erd'
        ? activeDiagram
        : currentView === 'flowchart'
          ? activeFlowchart
          : activeDrawing)
    const activeEntry = activeFile ? toWorkspaceFile(activeFile, currentView) : null
    return mergeProjectFiles(workspaceFiles, localProjectFiles, activeEntry ? [activeEntry] : [])
      .map(file => ({ file, type: file.type } satisfies ProjectFileTab))
  }, [projectId, workspaceFiles, localProjectFiles, currentView, currentFile, activeNote, activeDiagram, activeFlowchart, activeDrawing])

  const activeUid = currentFile ? getFileUid(currentFile) : currentView === 'notes'
    ? activeNoteUid
    : currentView === 'erd'
      ? activeDiagram?.uid || activeDiagramId
      : currentView === 'flowchart'
        ? activeFlowchart?.uid || activeFlowchartId
        : activeDrawing?.uid || activeDrawingId

  const navigateTo = (type: FeatureTab, file: any) => {
    if (panes && type !== 'db-client') {
      panes.select({ type, uid: String(getFileUid(file)), title: getFileName(file), projectId: String(projectId) })
      return
    }
    if (type === 'erd') {
      void handleDiagramSelect(String(getFileUid(file)))
      return
    }
    const feature = FEATURES.find(item => item.id === type)
    if (!feature) return
    const params = new URLSearchParams({ pid: String(projectId) })
    navigate(`${feature.route}/${getFileUid(file)}?${params}`)
  }

  const handleCreate = async () => {
    const name = newName.trim()
    if (!name || creating || !projectId) return
    setCreating(true)
    try {
      const pid = String(projectId)
      const type = createType
      const created = await createInFilePane(pid, options => {
        if (type === 'notes') return handleSidebarNoteCreate(name, pid, options)
        if (type === 'erd') return handleSidebarDiagramCreate(name, pid, options)
        if (type === 'flowchart') return handleSidebarFlowchartCreate(name, pid, options)
        return handleSidebarDrawingCreate(name, pid, options)
      }, record => createdPaneFile(type === 'notes' || type === 'erd' || type === 'flowchart' ? type : 'drawings', record, pid))
      // Cancelled choice of the open file to replace: keep the form so the name is not lost.
      if (!created) return
      setCreateOpen(false)
      setNewName('')
    } finally {
      setCreating(false)
    }
  }

  // The strip scrolls sideways when a Project has more files than fit; the arrows only show when there is more to reach.
  // Files that can open in split view; DB Client does not (ERD-007.4).
  const splitFileCount = projectFiles.filter(item => item.type !== 'db-client').length
  const stripRef = useRef<HTMLDivElement>(null)
  const [reach, setReach] = useState({ before: false, after: false })
  const measureReach = useCallback(() => {
    const strip = stripRef.current
    if (!strip) return
    const before = strip.scrollLeft > 1
    const after = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1
    setReach(prev => (prev.before === before && prev.after === after ? prev : { before, after }))
  }, [])

  useEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const revealActive = () => {
      const active = strip.querySelector<HTMLElement>('[aria-current="page"]')
      if (active) {
        const tab = active.getBoundingClientRect()
        const box = strip.getBoundingClientRect()
        if (tab.left < box.left) strip.scrollLeft -= box.left - tab.left + 8
        else if (tab.right > box.right) strip.scrollLeft += Math.min(tab.right - box.right + 8, tab.left - box.left)
      }
      measureReach()
    }
    revealActive()
    // Older WebViews have no ResizeObserver; the window size is then the only change that needs a new measurement.
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', revealActive)
      return () => window.removeEventListener('resize', revealActive)
    }
    const observer = new ResizeObserver(revealActive)
    observer.observe(strip)
    return () => observer.disconnect()
  }, [activeUid, projectFiles.length, measureReach, tabsTarget])

  const scrollStrip = (direction: -1 | 1) => {
    const strip = stripRef.current
    if (strip) strip.scrollBy({ left: direction * Math.max(strip.clientWidth * 0.6, 160), behavior: 'smooth' })
  }

  if (!projectId || (panes && !host) || !tabsTarget) return null

  return createPortal(
    <nav aria-label="Project files" className="flex w-full min-w-0 items-center gap-1 py-1">
      <div className="relative min-w-0 flex-1">
        {reach.before && (
          <button
            type="button"
            onClick={() => scrollStrip(-1)}
            className="absolute inset-y-0 left-0 z-10 flex items-center bg-gradient-to-r from-pane from-60% to-transparent pl-0.5 pr-3 text-muted-foreground hover:text-foreground"
            aria-label="Scroll files left"
          >
            <ChevronLeft className="size-4" />
          </button>
        )}
        {reach.after && (
          <button
            type="button"
            onClick={() => scrollStrip(1)}
            className="absolute inset-y-0 right-0 z-10 flex items-center bg-gradient-to-l from-pane from-60% to-transparent pl-3 pr-0.5 text-muted-foreground hover:text-foreground"
            aria-label="Scroll files right"
          >
            <ChevronRight className="size-4" />
          </button>
        )}
        <div
          ref={stripRef}
          onScroll={measureReach}
          onWheel={(event) => {
            // A mouse wheel only moves vertically; let it move the strip sideways.
            if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY
          }}
          className="overflow-x-auto overflow-y-hidden scrollbar-hide"
        >
          <div className="flex w-max items-center justify-start gap-0.5 py-1">
          {projectFiles.map(({ file, type }) => {
            const feature = FEATURES.find(item => item.id === type)!
            const Icon = feature.icon
            const uid = getFileUid(file)
            const pane: PaneFile | null = type === 'db-client' ? null : { type, uid: String(uid), title: getFileName(file), projectId: String(projectId) }
            return (
              <ProjectFileTabButton key={`${type}-${uid}`} file={pane} title={getFileName(file)} feature={feature.label} icon={Icon} iconClassName={FILE_TYPE_LOOK[type].color}
                active={currentView === type && String(activeUid) === String(uid)} alone={splitFileCount < 2} onSelect={() => navigateTo(type, file)} />
            )
          })}
          </div>
        </div>
      </div>

      <Popover open={createOpen} onOpenChange={open => { setCreateOpen(open); if (!open) setNewName('') }}>
        <TooltipProvider><Tooltip>
          <TooltipTrigger render={<span className="inline-flex shrink-0" />}>
            <PopoverTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Create file"><Plus /></Button>} />
          </TooltipTrigger>
          <TooltipContent side="bottom">Create file</TooltipContent>
        </Tooltip></TooltipProvider>
        <PopoverContent align="end" className="w-72 max-w-[calc(100vw-1rem)] overflow-hidden p-0">
            <div className="max-h-56 overflow-y-auto p-1">
              {FEATURES.filter(feature => feature.id !== 'db-client').map(feature => {
                const Icon = feature.icon
                return (
                  <button
                    key={feature.id}
                    onClick={() => setCreateType(feature.id as CreateFileType)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-accent",
                      createType === feature.id && "bg-accent text-accent-foreground"
                    )}
                  >
                    <Icon className={cn("size-4", FILE_TYPE_LOOK[feature.id].color)} />
                    <span className="flex-1">{feature.label}</span>
                    {createType === feature.id && <Check className="size-4" />}
                  </button>
                )
              })}
            </div>

            <div className="sticky bottom-0 flex gap-2 border-t bg-popover p-2">
              <Input
                aria-label="New file name"
                ref={inputRef}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreate()
                  if (e.key === 'Escape') {
                    setCreateOpen(false)
                    setNewName('')
                  }
                }}
                placeholder="New file name"
                className="h-8 text-xs"
                disabled={creating}
              />
              <button
                onClick={handleCreate}
                disabled={!newName.trim() || creating}
                className="h-8 shrink-0 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
              >
                Create
              </button>
            </div>
        </PopoverContent>
      </Popover>
    </nav>, tabsTarget
  )
}
