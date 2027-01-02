import React from 'react';
import { 
  Trash, 
  Folder, 
  RefreshCcw, 
  Trash2 as TrashIcon,
  Loader2,
  AlertTriangle
} from 'lucide-react';
import { toast } from 'sonner';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { apiFetch } from '@/lib/api';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { 
  Table, 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DbClientTrashSection } from './DbClientTrashSection';
import { useAuth } from '@/hooks/useAuth';
import { isFileCreator } from '@/lib/fileOwnership';

interface TrashViewProps {
  trashData: {
    projects: any[];
    diagrams: any[];
    dbClients: any[];
    notes: any[];
    drawings: any[];
    flowcharts: any[];
    retentionDays?: number;
  };
  restoreProject: (id: number) => Promise<void>;
  restoreDiagram: (id: number) => Promise<void>;
  restoreNote: (id: number) => Promise<void>;
  restoreDrawing: (id: number) => Promise<void>;
  restoreFlowchart: (id: number) => Promise<void>;
  restoreDbClient: (client: any) => Promise<void>;
  fetchTrash: () => void;
  handleProjectPermanentDelete: (file: any) => void;
  handleDiagramPermanentDelete: (file: any) => void;
  handleNotePermanentDelete: (file: any) => void;
  handleDrawingPermanentDelete: (file: any) => void;
  handleFlowchartPermanentDelete: (file: any) => void;
  handleDbClientPermanentDelete: (file: any) => void;
  isLoading?: boolean;
}

export function TrashView({
  trashData,
  restoreProject,
  restoreDiagram,
  restoreNote,
  restoreDrawing,
  restoreFlowchart,
  restoreDbClient,
  fetchTrash,
  handleProjectPermanentDelete,
  handleDiagramPermanentDelete,
  handleNotePermanentDelete,
  handleDrawingPermanentDelete,
  handleFlowchartPermanentDelete,
  handleDbClientPermanentDelete,
  isLoading = false
}: TrashViewProps) {
  const { user, isGuest } = useAuth();
  const canManageTrashItem = (item: any) => isFileCreator(item, user?.id, isGuest);
  // Cloud purges Trash on a server schedule; the number comes from the server so the promise is never shown early (Q19).
  const retentionDays = user?.isSso ? trashData.retentionDays || 0 : 0;
  const ownItems = [trashData.projects, trashData.diagrams, trashData.notes, trashData.drawings, trashData.flowcharts || []]
    .flat().filter(canManageTrashItem).length;
  const deletedAt = (item: any) => {
    const deleted = new Date(item.deleted_at || item.updated_at || item.created_at);
    const purge = retentionDays > 0 && item.deleted_at ? new Date(deleted.getTime() + retentionDays * 86_400_000) : null;
    return (
      <>
        {deleted.toLocaleString()}
        {purge && <span className="block text-xs">Deleted permanently on {purge.toLocaleDateString()}</span>}
      </>
    );
  };
  const emptyTrash = async () => {
    const res = await apiFetch('/api/trash', { method: 'DELETE' });
    if (!res.ok) { toast.error('Failed to empty Trash'); return; }
    toast.success('Trash emptied');
    fetchTrash();
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 border rounded-xl bg-card overflow-hidden relative">
      {/* Subtle Loading Overlay */}
      {isLoading && trashData.projects.length === 0 && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-popover">
          <Loader2 className="w-8 h-8 text-primary animate-spin opacity-60" />
          <p className="mt-2 text-xs font-medium text-muted-foreground">Loading trash...</p>
        </div>
      )}

      <div className="p-6 border-b shrink-0">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold flex items-center gap-2">
              <Trash size={24} className="text-muted-foreground" />
              Trash Bin
            </h2>
            <p className="text-sm text-muted-foreground">Manage your deleted files and projects. Items can be restored or permanently deleted.</p>
          </div>
          {retentionDays > 0 && ownItems > 0 && (
            <AlertDialog>
              <AlertDialogTrigger render={<Button variant="destructive" size="sm" />}>
                <TrashIcon size={14} className="mr-1" /> Empty Trash
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Empty Trash?</AlertDialogTitle>
                  <AlertDialogDescription>
                    {ownItems} item{ownItems === 1 ? '' : 's'} you created will be permanently deleted and can no longer be restored. Items created by others stay.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={emptyTrash}>Delete permanently</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
        {retentionDays > 0 && (
          <div role="note" className="mt-4 flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm text-warning">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <p>
              <span className="font-semibold">Warning: </span>
              Files in the Trash are permanently deleted after {retentionDays} days and can no longer be restored. Restore a file before then if you still need it.
            </p>
          </div>
        )}
      </div>
      <Tabs defaultValue="projects" className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 overflow-x-auto border-b px-6 py-3 custom-scrollbar">
          <TabsList className="w-max">
            <TabsTrigger value="projects">Projects ({trashData.projects.length})</TabsTrigger>
            <TabsTrigger value="diagrams">ERD ({trashData.diagrams.length})</TabsTrigger>
            <TabsTrigger value="db-clients">DB Client ({trashData.dbClients?.length || 0})</TabsTrigger>
            <TabsTrigger value="notes">Notes ({trashData.notes.length})</TabsTrigger>
            <TabsTrigger value="drawings">Drawings ({trashData.drawings.length})</TabsTrigger>
            <TabsTrigger value="flowcharts">Flowcharts ({trashData.flowcharts?.length || 0})</TabsTrigger>
          </TabsList>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar">
          <div className="p-6">
            {/* Projects Table */}
            <TabsContent value="projects" className="mt-0">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold flex items-center gap-2">
                <Folder size={18} className="text-muted-foreground" />
                Projects
              </h3>
              <Badge variant="outline">{trashData.projects.length} Items</Badge>
            </div>
            {trashData.projects.length === 0 ? (
              <div className="text-center py-12 border rounded-lg border-dashed text-muted-foreground">No deleted projects</div>
            ) : (
              <div className="border rounded-lg overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Project Name</TableHead>
                      <TableHead>Deleted At</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {trashData.projects.map((project) => (
                      <TableRow key={project.id}>
                        <TableCell className="font-medium flex items-center gap-2">
                          <Folder size={14} className="text-muted-foreground" />
                          {project.name}
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs">
                          {deletedAt(project)}
                        </TableCell>
                        <TableCell className="text-right">
                          {canManageTrashItem(project) ? (
                            <div className="flex justify-end gap-2">
                              <Button variant="outline" size="sm" onClick={async () => { await restoreProject(project.id); fetchTrash(); }}>
                                <RefreshCcw size={14} className="mr-1" /> Restore
                              </Button>
                              <Button variant="destructive" size="sm" onClick={() => handleProjectPermanentDelete(project)}>
                                <TrashIcon size={14} className="mr-1" /> Delete
                              </Button>
                            </div>
                          ) : <span className="text-xs text-muted-foreground">Creator only</span>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            </TabsContent>

            {/* Diagrams Table */}
            <TabsContent value="diagrams" className="mt-0">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold flex items-center gap-2">
                <FileTypeIcon type="erd" className="size-4.5" />
                Diagrams
              </h3>
              <Badge variant="outline">{trashData.diagrams.length} Items</Badge>
            </div>
            {trashData.diagrams.length === 0 ? (
              <div className="text-center py-12 border rounded-lg border-dashed text-muted-foreground">No deleted diagrams</div>
            ) : (
              <div className="border rounded-lg overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Diagram Name</TableHead>
                      <TableHead>Project</TableHead>
                      <TableHead>Deleted At</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {trashData.diagrams.map((file) => (
                      <TableRow key={file.id}>
                        <TableCell className="font-medium flex items-center gap-2">
                          <FileTypeIcon type="erd" className="size-3.5" />
                          {file.name}
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs font-semibold">
                          {file.projects?.name || '-'}
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs">
                          {deletedAt(file)}
                        </TableCell>
                        <TableCell className="text-right">
                          {canManageTrashItem(file) ? (
                            <div className="flex justify-end gap-2">
                              <Button variant="outline" size="sm" onClick={async () => { await restoreDiagram(file); }}>
                                <RefreshCcw size={14} className="mr-1" /> Restore
                              </Button>
                              <Button variant="destructive" size="sm" onClick={() => handleDiagramPermanentDelete(file)}>
                                <TrashIcon size={14} className="mr-1" /> Delete
                              </Button>
                            </div>
                          ) : <span className="text-xs text-muted-foreground">Creator only</span>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            </TabsContent>

            <TabsContent value="db-clients" className="mt-0">
              <DbClientTrashSection
                clients={trashData.dbClients || []}
                restore={restoreDbClient}
                permanentlyDelete={handleDbClientPermanentDelete}
              />
            </TabsContent>

            {/* Notes Table */}
            <TabsContent value="notes" className="mt-0">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold flex items-center gap-2">
                <FileTypeIcon type="notes" className="size-4.5" />
                Notes
              </h3>
              <Badge variant="outline">{trashData.notes.length} Items</Badge>
            </div>
            {trashData.notes.length === 0 ? (
              <div className="text-center py-12 border rounded-lg border-dashed text-muted-foreground">No deleted notes</div>
            ) : (
              <div className="border rounded-lg overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Note Title</TableHead>
                      <TableHead>Project</TableHead>
                      <TableHead>Deleted At</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {trashData.notes.map((note) => (
                      <TableRow key={note.id}>
                        <TableCell className="font-medium flex items-center gap-2">
                          <FileTypeIcon type="notes" className="size-3.5" />
                          {note.title}
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs font-semibold">
                          {note.projects?.name || '-'}
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs">
                          {deletedAt(note)}
                        </TableCell>
                        <TableCell className="text-right">
                          {canManageTrashItem(note) ? (
                            <div className="flex justify-end gap-2">
                              <Button variant="outline" size="sm" onClick={async () => { await restoreNote(note); }}>
                                <RefreshCcw size={14} className="mr-1" /> Restore
                              </Button>
                              <Button variant="destructive" size="sm" onClick={() => handleNotePermanentDelete(note)}>
                                <TrashIcon size={14} className="mr-1" /> Delete
                              </Button>
                            </div>
                          ) : <span className="text-xs text-muted-foreground">Creator only</span>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            </TabsContent>

            {/* Drawings Table */}
            <TabsContent value="drawings" className="mt-0">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold flex items-center gap-2">
                <FileTypeIcon type="drawings" className="size-4.5" />
                Drawings
              </h3>
              <Badge variant="outline">{trashData.drawings.length} Items</Badge>
            </div>
            {trashData.drawings.length === 0 ? (
              <div className="text-center py-12 border rounded-lg border-dashed text-muted-foreground">No deleted drawings</div>
            ) : (
              <div className="border rounded-lg overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Drawing Title</TableHead>
                      <TableHead>Project</TableHead>
                      <TableHead>Deleted At</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {trashData.drawings.map((drawing) => (
                      <TableRow key={drawing.id}>
                        <TableCell className="font-medium flex items-center gap-2">
                          <FileTypeIcon type="drawings" className="size-3.5" />
                          {drawing.title}
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs font-semibold">
                          {drawing.projects?.name || '-'}
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs">
                          {deletedAt(drawing)}
                        </TableCell>
                        <TableCell className="text-right">
                          {canManageTrashItem(drawing) ? (
                            <div className="flex justify-end gap-2">
                              <Button variant="outline" size="sm" onClick={async () => { await restoreDrawing(drawing); }}>
                                <RefreshCcw size={14} className="mr-1" /> Restore
                              </Button>
                              <Button variant="destructive" size="sm" onClick={() => handleDrawingPermanentDelete(drawing)}>
                                <TrashIcon size={14} className="mr-1" /> Delete
                              </Button>
                            </div>
                          ) : <span className="text-xs text-muted-foreground">Creator only</span>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            </TabsContent>
            {/* Flowcharts Table */}
            <TabsContent value="flowcharts" className="mt-0">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold flex items-center gap-2">
                <FileTypeIcon type="flowchart" className="size-4.5" />
                Flowcharts
              </h3>
              <Badge variant="outline">{trashData.flowcharts?.length || 0} Items</Badge>
            </div>
            {!trashData.flowcharts || trashData.flowcharts.length === 0 ? (
              <div className="text-center py-12 border rounded-lg border-dashed text-muted-foreground">No deleted flowcharts</div>
            ) : (
              <div className="border rounded-lg overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Flowchart Title</TableHead>
                      <TableHead>Project</TableHead>
                      <TableHead>Deleted At</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {trashData.flowcharts.map((flowchart) => (
                      <TableRow key={flowchart.id}>
                        <TableCell className="font-medium flex items-center gap-2">
                          <FileTypeIcon type="flowchart" className="size-3.5" />
                          {flowchart.title}
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs font-semibold">
                          {flowchart.projects?.name || '-'}
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs">
                          {deletedAt(flowchart)}
                        </TableCell>
                        <TableCell className="text-right">
                          {canManageTrashItem(flowchart) ? (
                            <div className="flex justify-end gap-2">
                              <Button variant="outline" size="sm" onClick={async () => { await restoreFlowchart(flowchart); }}>
                                <RefreshCcw size={14} className="mr-1" /> Restore
                              </Button>
                              <Button variant="destructive" size="sm" onClick={() => handleFlowchartPermanentDelete(flowchart)}>
                                <TrashIcon size={14} className="mr-1" /> Delete
                              </Button>
                            </div>
                          ) : <span className="text-xs text-muted-foreground">Creator only</span>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            </TabsContent>
          </div>
        </div>
      </Tabs>
    </div>
  );
}
