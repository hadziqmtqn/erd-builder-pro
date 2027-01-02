import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Excalidraw, MainMenu, WelcomeScreen } from "@excalidraw/excalidraw";
import { Drawing } from '../types';
import { compressImage } from '../lib/image-compression';
import { apiFetch } from '../lib/api';
import { useDrawingReports } from '../hooks/useDrawingReports';
import { readDrawing } from '../lib/drawing-content';
import { useWorkspace } from '../providers/WorkspaceContext';
import DrawingCommentMarkers from '@/components/diagram/DrawingCommentMarkers';
import { Button } from '@/components/ui/button';
import { MessageSquare } from 'lucide-react';
import { toast } from 'sonner';
import { onDrawingExportRequest } from '@/lib/drawing-export';

interface ExcalidrawEditorProps {
  drawing: Drawing;
  onChange?: (data: string) => void;
  onDelete: (id: number) => void;
  isReadOnly?: boolean;
  compact?: boolean;
  commentsEnabled?: boolean;
}

export default function ExcalidrawEditor({ drawing, onChange, onDelete, isReadOnly = false, compact = false, commentsEnabled = false }: ExcalidrawEditorProps) {
  const { resolvedTheme, isGuest } = useWorkspace();
  const [excalidrawAPI, setExcalidrawAPI] = useState<any>(null);
  const [selectedCommentElementId, setSelectedCommentElementId] = useState<string | null>(null);
  const commentMarkerContainerRef = useRef<HTMLDivElement>(null);
  const drawingRef = useRef(drawing);
  const processedFileIds = useRef<Set<string>>(new Set());
  const fileUrlMap = useRef<Map<string, string>>(new Map()); // Maps fileId to R2 URL
  const isProcessingFiles = useRef(false); // Guard to prevent infinite loops
  const isMountedRef = useRef(true); // Track if component is mounted
  const isDesktopApp = typeof window !== 'undefined' &&
    !!((window as any).__TAURI__ || (window as any).__TAURI_INTERNALS__);

  const fileDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const processNewFilesRef = useRef<((files: any) => Promise<void>) | null>(null);

  // Keep drawingRef up to date
  useEffect(() => {
    drawingRef.current = drawing;
  }, [drawing]);

  // Clean up throttles on unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (fileDebounceRef.current) clearTimeout(fileDebounceRef.current);
    };
  }, []);

  const { noteScene, reportNow } = useDrawingReports({
    excalidrawAPI, data: drawing.data, imageUrlsRef: fileUrlMap, isReadOnly, onChange,
  });

  // Export in the file row opens the dialog of Excalidraw itself. Only its app state changes, never the drawing (BUG-184).
  useEffect(() => {
    if (!excalidrawAPI || compact) return;
    return onDrawingExportRequest([drawing.uid, drawing.id], () => excalidrawAPI.updateScene({ appState: { openDialog: { name: 'imageExport' } } }));
  }, [excalidrawAPI, compact, drawing.uid, drawing.id]);

  // ——— Helper: debounced file processing ———
  const scheduleFileProcessing = useCallback((files: any) => {
    if (fileDebounceRef.current) clearTimeout(fileDebounceRef.current);
    fileDebounceRef.current = setTimeout(() => {
      if (isMountedRef.current && processNewFilesRef.current) {
        processNewFilesRef.current(files);
      }
    }, 500);
  }, []);

  // Helper to process and upload new files to R2
  const processNewFiles = useCallback(async (files: any) => {
    // Guard against infinite loops - don't process if already processing or unmounted
    if (!isMountedRef.current || isProcessingFiles.current || !excalidrawAPI || !files) return;
    
    // Desktop and Guest files keep images as base64 inside the drawing (Excalidraw's own format): there is no upload.
    if (isDesktopApp || isGuest) return;
    
    const fileIds = Object.keys(files);
    const newFilesToProcess = fileIds.filter(id => 
      !processedFileIds.current.has(id) && 
      !fileUrlMap.current.has(id) &&
      files[id].dataURL.startsWith('data:image/')
    );

    if (newFilesToProcess.length === 0) return;

    // Mark as processing immediately
    isProcessingFiles.current = true;

    try {
      for (const id of newFilesToProcess) {
        const fileData = files[id];
        
        // Decode locally: production CSP does not allow fetch(data:).
        const bytes = Uint8Array.from(atob(fileData.dataURL.split(',')[1]), char => char.charCodeAt(0));
        const blob = new Blob([bytes], { type: fileData.mimeType });
        
        const file = new File([blob], `excalidraw_${id}`, { type: fileData.mimeType });

        // Compress
        const compressedFile = await compressImage(file);

        // Upload to R2
        const formData = new FormData();
        formData.append('image', compressedFile);
        formData.append('feature', 'drawings');
        if (drawingRef.current.uid) formData.append('document', drawingRef.current.uid);

        const uploadRes = await apiFetch('/api/upload', {
          method: 'POST',
          body: formData,
          credentials: 'include',
        });

        const result = await uploadRes.json().catch(() => ({}));
        if (!uploadRes.ok) {
          throw new Error(result.error || 'Upload failed');
        }
        if (!result.url) throw new Error('Upload did not return an image URL');
        const cleanUrl = result.url.replace(/\\n/g, '').replace(/\\r/g, '').trim();
        fileUrlMap.current.set(id, cleanUrl);
        processedFileIds.current.add(id);
      }

    } catch (err) {
      console.error("Failed to process Excalidraw files for R2:", err);
      toast.error(`Failed to upload image: ${err instanceof Error ? err.message : 'Upload failed'}`);
    } finally {
      // Always reset the processing flag
      isProcessingFiles.current = false;
      if (isMountedRef.current) {
        // Persist uploaded URLs immediately, using the latest canvas edits (DATA-003).
        reportNow();
        const files = excalidrawAPI.getFiles();
        if (Object.keys(files).some(id => !newFilesToProcess.includes(id) && !processedFileIds.current.has(id) && !fileUrlMap.current.has(id) && files[id].dataURL.startsWith('data:image/'))) {
          scheduleFileProcessing(files);
        }
      }
    }
  }, [excalidrawAPI, reportNow, isDesktopApp, isGuest, scheduleFileProcessing]);

  useEffect(() => {
    processNewFilesRef.current = processNewFiles;
  }, [processNewFiles]);

  // Excalidraw reads this once, when it mounts; `useDrawingReports` shows what replaces the file later.
  const initialData = useMemo(() => {
    const scene = readDrawing(drawing.data);
    return scene && { ...scene, appState: { ...scene.appState, theme: 'dark' } };
  }, [drawing.id]);

  const handleChange = useCallback((elements: readonly any[], appState: any, files: any) => {
    // Guard: Component unmounted
    if (!isMountedRef.current) return;

    noteScene(elements, appState, files);

    const selectedIds = commentsEnabled && !compact
      ? Object.keys(appState?.selectedElementIds || {}).filter(id => appState.selectedElementIds[id] && elements.some(element => element.id === id && element.isDeleted !== true))
      : [];
    const nextSelectedId = selectedIds[0] ?? null;
    setSelectedCommentElementId(current => current === nextSelectedId ? current : nextSelectedId);

    // A view-only file reports no scene: panning must not mark it as edited or queue a save (DATA-004).
    if (isReadOnly) return;

    // Schedule file processing with its own debounce (separate from scene throttle)
    scheduleFileProcessing(files);
  }, [commentsEnabled, compact, noteScene, isReadOnly, scheduleFileProcessing]);

  const uiOptions = useMemo(() => ({
    canvasActions: {
      toggleTheme: false,
      export: { saveFileToDisk: !compact },
    },
  }), [compact]);

  return (
    <div className="flex flex-col h-full bg-background text-foreground overflow-hidden">
      {/* Excalidraw Area */}
      <div ref={commentMarkerContainerRef} className="flex-1 relative">
        <Excalidraw
          excalidrawAPI={setExcalidrawAPI}
          initialData={initialData}
          onChange={handleChange}
          theme={resolvedTheme}
          UIOptions={uiOptions}
          viewModeEnabled={isReadOnly}
        >
          {!compact && <WelcomeScreen />}
          {!compact && <MainMenu>
              <MainMenu.DefaultItems.ClearCanvas />
              <MainMenu.DefaultItems.SaveAsImage />
              <MainMenu.DefaultItems.ChangeCanvasBackground />
              <MainMenu.DefaultItems.Export />
              <MainMenu.DefaultItems.Help />
          </MainMenu>}
        </Excalidraw>
        {/* commentsEnabled is never set on a public link, so read-only here means a Team viewer who still sees threads. */}
        {commentsEnabled && !compact && excalidrawAPI && (
          <DrawingCommentMarkers api={excalidrawAPI} containerRef={commentMarkerContainerRef} />
        )}
        {commentsEnabled && !compact && selectedCommentElementId && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="absolute bottom-4 right-4 z-50 shadow-float"
            onClick={() => window.dispatchEvent(new CustomEvent('project-comment-open-request', {
              detail: { featureType: 'drawing', type: 'point', id: selectedCommentElementId },
            }))}
          >
            <MessageSquare aria-hidden="true" />
            Comment
          </Button>
        )}
      </div>
    </div>
  );
}
