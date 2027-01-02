import { useState } from "react"
import { FolderClosed, FolderOpen, Pencil, Plus, Trash2, Users } from "lucide-react"
import { useLocation, useNavigate } from "react-router-dom"

import { MoveProjectToTrashDialog } from "@/components/modals/TrashDialogs"
import { useWorkspace } from "@/providers/WorkspaceProvider"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogClose,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NameListSkeleton } from "@/components/FileListSkeleton"
import {
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import { isFileCreator } from "@/lib/fileOwnership"
import { UNASSIGNED_PROJECT } from "@/lib/file-types"
import { countOf, useProjectCounts } from "@/lib/project-counts"
import { cn } from "@/lib/utils"
import { ProjectAccessDialog } from "@/components/team/ProjectAccessDialog"
import type { Project } from "@/types"
import { SidebarRowAction } from "./SidebarRowAction"

interface WorkspaceSidebarPanelProps {
  activeTeamId: string | null
  isProjectsLoading?: boolean
  onProjectCreate: (name: string) => void
  onProjectDelete: (id: number | string) => Promise<true | string>
  onProjectUpdate: (id: number | string, name: string) => void
  projects: Project[]
  user: any
}

const filesLabel = (files: number) => `${files} ${files === 1 ? "file" : "files"}`

/** At the end of a row, where the menu button comes while the row is used. The name of the row says it to a screen reader. */
const FileCount = ({ files, className }: { files: number; className?: string }) =>
  <SidebarMenuBadge aria-hidden="true" className={cn("right-2.5 font-normal text-muted-foreground", className)}>{files}</SidebarMenuBadge>

/** Projects group of the single sidebar; a Project opens its file page (COL-008). */
export function WorkspaceSidebarPanel({
  activeTeamId,
  isProjectsLoading,
  onProjectCreate,
  onProjectDelete,
  onProjectUpdate,
  projects,
  user,
}: WorkspaceSidebarPanelProps) {
  const location = useLocation()
  const navigate = useNavigate()
  const [editingProject, setEditingProject] = useState<{ id: number | string; name: string } | null>(null)
  const [renameValue, setRenameValue] = useState("")
  const [deletingProject, setDeletingProject] = useState<{ id: number | string; name: string } | null>(null)
  const [accessProject, setAccessProject] = useState<{ id: number | string; name: string } | null>(null)
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [createName, setCreateName] = useState("")

  const activeProjects = projects.filter((project) => !project.is_deleted)
  const openProjectKey = location.pathname.match(/^\/projects\/([^/]+)$/)?.[1]
  const selectedWorkspaceUid = openProjectKey ? decodeURIComponent(openProjectKey) : null
  // An open file keeps its Project highlighted (BUG-030).
  const { activeDocument } = useWorkspace()
  const isFileOpen = /^\/(notes|diagrams|drawings|flowcharts|db-client)\/[^/]+$/.test(location.pathname)
  const openFileProjectId = isFileOpen ? activeDocument?.project_id ?? activeDocument?.projectId ?? null : null
  const counts = useProjectCounts()
  const unassignedFiles = countOf(counts, "null")?.files ?? 0
  const handleProjectClick = (uid: string | null | undefined, fallbackId?: number | string) => {
    const key = uid ?? (fallbackId != null ? String(fallbackId) : null)
    if (key) navigate(`/projects/${encodeURIComponent(key)}`)
  }

  return (
    <>
      <SidebarGroup>
        <SidebarGroupLabel className="pointer-coarse:h-11">Projects</SidebarGroupLabel>
        <SidebarGroupAction
          title="New Project"
          aria-label="New Project"
          className="pointer-coarse:top-3"
          onClick={() => {
            setCreateName("")
            setIsCreateOpen(true)
          }}
        >
          <Plus />
        </SidebarGroupAction>
        <SidebarGroupContent>
          <SidebarMenu>
                {isProjectsLoading ? (
                  <NameListSkeleton rows={3} />
                ) : activeProjects.length === 0 ? (
                  <div className="px-4 py-2 text-xs text-muted-foreground">
                    No projects yet
                  </div>
                ) : (
                  activeProjects.map((project) => {
                    const isActive = selectedWorkspaceUid === project.uid || selectedWorkspaceUid === String(project.id ?? "") || (openFileProjectId != null && String(openFileProjectId) === String(project.id))
                    const files = countOf(counts, project.id)?.files
                    return <SidebarMenuItem key={project.uid ?? project.id}>
                      {/* The menu button is beside this button, not inside it: a button in a button is invalid HTML. */}
                      <SidebarMenuButton
                        className="pr-10"
                        tooltip={project.name}
                        aria-label={files === undefined ? undefined : `${project.name}, ${filesLabel(files)}`}
                        isActive={isActive}
                        onClick={() => handleProjectClick(project.uid, project.id)}
                      >
                        <FolderClosed aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate text-left">{project.name}</span>
                      </SidebarMenuButton>
                      {files !== undefined && <FileCount files={files} className={cn("group-hover/menu-item:opacity-0 group-has-[[data-row-action]:focus-visible]/menu-item:opacity-0 group-has-aria-expanded/menu-item:opacity-0", isActive && "pointer-coarse:hidden")} />}
                      <DropdownMenu>
                        <DropdownMenuTrigger render={<SidebarRowAction onTouch={isActive} aria-label={`Project options for ${project.name}`} />} />
                        <DropdownMenuContent align="end" className="min-w-44">
                          {activeTeamId && (project.access_role === "owner" || project.access_role === "manager") && (
                            <>
                              <DropdownMenuItem onClick={() => setAccessProject({ id: project.id, name: project.name })}>
                                <Users className="size-3.5" aria-hidden="true" />
                                Manage access
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                            </>
                          )}
                          {isFileCreator(project, user?.id, user?.id === "guest") ? (
                            <>
                              <DropdownMenuItem onClick={() => {
                                setRenameValue(project.name)
                                setEditingProject(project)
                              }}>
                                <Pencil className="size-3.5" aria-hidden="true" />
                                Rename
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem onClick={() => setDeletingProject(project)}>
                                <Trash2 className="size-3.5 text-destructive" aria-hidden="true" />
                                Delete
                              </DropdownMenuItem>
                            </>
                          ) : (
                            <DropdownMenuItem disabled>Only the creator can rename or delete</DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </SidebarMenuItem>
                  })
                )}
                {unassignedFiles > 0 && (
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      className="pr-10"
                      tooltip="Unassigned"
                      aria-label={`Unassigned, ${filesLabel(unassignedFiles)}`}
                      isActive={selectedWorkspaceUid === UNASSIGNED_PROJECT}
                      onClick={() => handleProjectClick(UNASSIGNED_PROJECT)}
                    >
                      <FolderOpen aria-hidden="true" />
                      <span>Unassigned</span>
                    </SidebarMenuButton>
                    <FileCount files={unassignedFiles} />
                  </SidebarMenuItem>
                )}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>

      <ProjectAccessDialog project={accessProject} onOpenChange={(open) => { if (!open) setAccessProject(null) }} />

      <Dialog open={editingProject !== null} onOpenChange={(open) => { if (!open) setEditingProject(null) }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Rename Project</DialogTitle></DialogHeader>
          <DialogBody>
            <Field>
              <FieldLabel htmlFor="rename-project-input">Name</FieldLabel>
              <Input
                id="rename-project-input"
                value={renameValue}
                onChange={(event) => setRenameValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && renameValue.trim() && editingProject) {
                    onProjectUpdate(editingProject.id, renameValue.trim())
                    setEditingProject(null)
                  }
                }}
                autoFocus
              />
            </Field>
          </DialogBody>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" className="h-8.5" />}>Cancel</DialogClose>
            <Button
              className="h-8.5 px-6"
              disabled={!renameValue.trim()}
              onClick={() => {
                if (editingProject && renameValue.trim()) {
                  onProjectUpdate(editingProject.id, renameValue.trim())
                  setEditingProject(null)
                }
              }}
            >
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Create Project</DialogTitle></DialogHeader>
          <DialogBody>
            <Field>
              <FieldLabel htmlFor="create-project-input">Project name</FieldLabel>
              <Input
                id="create-project-input"
                value={createName}
                onChange={(event) => setCreateName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && createName.trim()) {
                    onProjectCreate(createName.trim())
                    setIsCreateOpen(false)
                    setCreateName("")
                  }
                }}
                autoFocus
              />
            </Field>
          </DialogBody>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" className="h-8.5" />}>Cancel</DialogClose>
            <Button
              className="h-8.5 px-6"
              disabled={!createName.trim()}
              onClick={() => {
                if (createName.trim()) {
                  onProjectCreate(createName.trim())
                  setIsCreateOpen(false)
                  setCreateName("")
                }
              }}
            >
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <MoveProjectToTrashDialog project={deletingProject && { ...deletingProject, files_count: countOf(counts, deletingProject.id)?.files }} onMove={onProjectDelete} onClose={() => setDeletingProject(null)} />
    </>
  )
}
