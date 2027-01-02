import { useState, useCallback, useRef, useEffect } from 'react';
import { toast } from 'sonner';
import { Diagram, Note, Drawing, Flowchart, Project } from '../types';
import { localPersistence } from '../lib/localPersistence';
import { apiFetch } from '../lib/api';

export function useTrash(isGuest: boolean = false) {
  const [trashData, setTrashData] = useState<{
    diagrams: Diagram[];
    dbClients: any[];
    notes: Note[];
    drawings: Drawing[];
    flowcharts: Flowchart[];
    projects: Project[];
    /** Days until the server purges Trash automatically; 0 means never (CLD-010 Q19). */
    retentionDays?: number;
  }>({ diagrams: [], dbClients: [], notes: [], drawings: [], flowcharts: [], projects: [] });
  const [isLoading, setIsLoading] = useState(true);
  const isGuestRef = useRef(isGuest);
  useEffect(() => { isGuestRef.current = isGuest; }, [isGuest]);
  const isGuestCheck = (): boolean =>
    isGuestRef.current || sessionStorage.getItem('auth_mode') === 'guest';

  const fetchTrash = useCallback(async () => {
    if (isGuestCheck()) {
      try {
        const [files, notes, drawings, flowchart, projects] = await Promise.all([
          localPersistence.getAllResources('erd'),
          localPersistence.getAllResources('notes'),
          localPersistence.getAllResources('drawings'),
          localPersistence.getAllResources('flowchart'),
          localPersistence.getAllResources('project'),
        ]);

        const filterDeleted = (list: any[]) => list.filter(item => item.is_deleted);
        
        setTrashData({
          diagrams: filterDeleted(files),
          dbClients: [],
          notes: filterDeleted(notes),
          drawings: filterDeleted(drawings),
          flowcharts: filterDeleted(flowchart),
          projects: filterDeleted(projects),
        });
      } catch (err) {
        console.error('Error fetching guest trash:', err);
      }
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    try {
      const res = await apiFetch('/api/trash');
      if (res.ok) {
        const data = await res.json();
        const sortedData = {
          diagrams: Array.isArray(data.diagrams) ? data.diagrams.sort((a: any, b: any) => b.id - a.id) : [],
          dbClients: Array.isArray(data.db_clients) ? data.db_clients.sort((a: any, b: any) => b.id - a.id) : [],
          notes: Array.isArray(data.notes) ? data.notes.sort((a: any, b: any) => b.id - a.id) : [],
          drawings: Array.isArray(data.drawings) ? data.drawings.sort((a: any, b: any) => b.id - a.id) : [],
          flowcharts: Array.isArray(data.flowcharts) ? data.flowcharts.sort((a: any, b: any) => b.id - a.id) : [],
          projects: Array.isArray(data.projects) ? data.projects.sort((a: any, b: any) => b.id - a.id) : [],
          retentionDays: Number(data.retention_days) || 0,
        };
        setTrashData(sortedData);
      }
    } catch (err) {
      console.error('Error fetching trash:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const restoreResource = async (id: number | string) => {
    if (isGuestCheck()) {
      const item = await localPersistence.getResource(id);
      if (item) {
        item.is_deleted = false;
        item.deleted_at = undefined;
        await localPersistence.saveResource(item);
        fetchTrash();
        toast.success('Restored successfully locally');
        return true;
      }
      return false;
    }
    return false;
  };

  const restoreNote = async (id: number | string) => {
    if (isGuestCheck()) return restoreResource(id);
    try {
      const res = await apiFetch(`/api/notes/${id}/restore`, { method: 'POST' });
      if (res.ok) {
        fetchTrash();
        toast.success('Note restored successfully');
      } else {
        toast.error('Failed to restore note');
      }
    } catch (err) {
      toast.error('Error restoring note');
    }
  };

  const restoreDrawing = async (id: number | string) => {
    if (isGuestCheck()) return restoreResource(id);
    try {
      const res = await apiFetch(`/api/drawings/${id}/restore`, { method: 'POST' });
      if (res.ok) {
        fetchTrash();
        toast.success('Drawing restored successfully');
      } else {
        toast.error('Failed to restore drawing');
      }
    } catch (err) {
      toast.error('Error restoring drawing');
    }
  };

  const restoreFlowchart = async (id: number | string) => {
    if (isGuestCheck()) return restoreResource(id);
    try {
      const res = await apiFetch(`/api/flowcharts/${id}/restore`, { method: 'POST' });
      if (res.ok) {
        fetchTrash();
        toast.success('Flowchart restored successfully');
      } else {
        toast.error('Failed to restore flowchart');
      }
    } catch (err) {
      toast.error('Error restoring flowchart');
    }
  };

  const restoreDbClient = async (id: number | string) => {
    const res = await apiFetch(`/api/db-clients/${id}/restore`, { method: 'POST' });
    if (!res.ok) { toast.error('Failed to restore DB Client'); return; }
    await fetchTrash();
    toast.success('DB Client restored successfully');
  };

  const deleteDbClientPermanent = async (id: number | string) =>
    (await apiFetch(`/api/db-clients/${id}/permanent`, { method: 'DELETE' })).ok;

  return {
    trashData,
    setTrashData,
    fetchTrash,
    restoreNote,
    restoreDrawing,
    restoreFlowchart,
    restoreDbClient,
    deleteDbClientPermanent,
    isLoading
  };
}
