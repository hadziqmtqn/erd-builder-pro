import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Excalidraw, MainMenu, WelcomeScreen } from "@excalidraw/excalidraw";
import { Drawing } from '../types';
import { compressImage } from '../lib/image-compression';
import { apiFetch } from '../lib/api';
import { useWorkspace } from '../providers/WorkspaceContext';
import DrawingCommentMarkers from '@/components/diagram/DrawingCommentMarkers';
import { Button } from '@/components/ui/button';
import { MessageSquare } from 'lucide-react';
import { toast } from 'sonner';

interface ExcalidrawEditorProps {
  drawing: Drawing;
  onSave: (drawing: Drawing) => void;
  onChange?: (data: string) => void;
  onDelete: (id: number) => void;
  isReadOnly?: boolean;
  compact?: boolean;
  commentsEnabled?: boolean;
}

export default function ExcalidrawEditor({ drawing, onSave, onChange, onDelete, isReadOnly = false, compact = false, commentsEnabled = false }: ExcalidrawEditorProps) {
  const { resolvedTheme, isGuest } = useWorkspace();
  const [excalidrawAPI, setExcalidrawAPI] = useState<any>(null);
  const [selectedCommentElementId, setSelectedCommentElementId] = useState<string | null>(null);
  const commentMarkerContainerRef = useRef<HTMLDivElement>(null);
  const lastDataRef = useRef(drawing.data);
  const isReady = useRef(false);
  const drawingRef = useRef(drawing);
  const processedFileIds = useRef<Set<string>>(new Set());
  const fileUrlMap = useRef<Map<string, string>>(new Map()); // Maps fileId to R2 URL
  const isProcessingFiles = useRef(false); // Guard to prevent infinite loops
  const isMountedRef = useRef(true); // Track if component is mounted
  const isDesktopApp = typeof window !== 'undefined' &&
    !!((window as any).__TAURI__ || (window as any).__TAURI_INTERNALS__);

  // ——— New: throttle/debounce refs for canvas ———
  const latestSceneRef = useRef<{ elements: any[]; appState: any; files: any } | null>(null);
  const rAFIdRef = useRef<number | null>(null);
  const fileDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const lastEmittedDataRef = useRef<string | null>(null);
  // What another member would see changed. Panning or selecting alone is not saved, so it neither signals other
  // editors nor bumps the version under their next save (BUG-023).
  const lastContentKeyRef = useRef<string | null>(null);
  const processNewFilesRef = useRef<((files: any) => Promise<void>) | null>(null);

  // Store callbacks in refs to prevent dependency cycles
  const onSaveRef = useRef(onSave);
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onSaveRef.current = onSave;
    onChangeRef.current = onChange;
  }, [onSave, onChange]);

  // Keep drawingRef up to date
  useEffect(() => {
    drawingRef.current = drawing;
  }, [drawing]);

  // Clean up throttles on unmount
  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      if (rAFIdRef.current !== null) cancelAnimationFrame(rAFIdRef.current);
      if (fileDebounceRef.current) clearTimeout(fileDebounceRef.current);
    };
  }, []);

  // ——— Helper: emit batched scene data (called from rAF) ———
  const emitLatestScene = useCallback(() => {
    if (!isMountedRef.current || !latestSceneRef.current) return;

    const { elements, appState, files } = latestSceneRef.current;
    latestSceneRef.current = null; // consumed

    // Sanitize files: replace base64 with R2 URLs (web mode only)
    const cleanFiles = { ...files };
    let wasSanitized = false;
    if (!isDesktopApp) {
      Object.keys(cleanFiles).forEach(id => {
        const mappedUrl = fileUrlMap.current.get(id);
        const currentFile = cleanFiles[id];
        if (mappedUrl && currentFile && typeof currentFile.dataURL === 'string' && currentFile.dataURL.startsWith('data:image/')) {
          cleanFiles[id] = { ...currentFile, dataURL: mappedUrl };
          wasSanitized = true;
        }
      });
    }

    const { collaborators, ...safeAppState } = appState;
    const data = JSON.stringify({ elements, appState: safeAppState, files: cleanFiles });

    // Dedup: skip if data hasn't changed from last emitted
    if (data === lastEmittedDataRef.current && !wasSanitized) return;
    lastEmittedDataRef.current = data;

    const contentKey = sceneContentKey(elements, files, appState);
    if (contentKey === lastContentKeyRef.current && !wasSanitized) return;
    lastContentKeyRef.current = contentKey;

    const isEmpty = !elements || elements.length === 0;
    const hadData = lastDataRef.current &&
      lastDataRef.current !== '[]' && lastDataRef.current !== '' &&
      lastDataRef.current !== '{"elements":[],"appState":{"theme":"dark"},"files":{}}' &&
      lastDataRef.current !== '{"elements":[],"appState":{"theme":"light"},"files":{}}';

    if (isEmpty && hadData) {
      console.warn("Excalidraw reported empty state while we had data. Ignoring to prevent reset.");
      return;
    }

    if (data !== lastDataRef.current || wasSanitized) {
      lastDataRef.current = data;
      if (onChangeRef.current) {
        onChangeRef.current(data);
      }
    }
  }, []);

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
        latestSceneRef.current = {
          elements: excalidrawAPI.getSceneElements(),
          appState: excalidrawAPI.getAppState(),
          files: excalidrawAPI.getFiles(),
        };
        emitLatestScene();
        const files = excalidrawAPI.getFiles();
        if (Object.keys(files).some(id => !newFilesToProcess.includes(id) && !processedFileIds.current.has(id) && !fileUrlMap.current.has(id) && files[id].dataURL.startsWith('data:image/'))) {
          scheduleFileProcessing(files);
        }
      }
    }
  }, [excalidrawAPI, emitLatestScene, isDesktopApp, isGuest, scheduleFileProcessing]);

  useEffect(() => {
    processNewFilesRef.current = processNewFiles;
  }, [processNewFiles]);

  // Prepare initial data for the component mount
  const initialData = useMemo(() => {
    if (!drawing.data || drawing.data === '[]' || drawing.data === '') return null;
    try {
      const parsed = JSON.parse(drawing.data);
      const { collaborators, ...safeAppState } = parsed.appState || {};
      
      // Seed processedFileIds and fileUrlMap with existing IDs to avoid re-uploading
      // Also sanitize URLs to fix any whitespace/newline issues
      const filesObject = parsed.files || {};
      const sanitizedFiles: any = {};
      
      if (filesObject) {
        Object.keys(filesObject).forEach(id => {
          const file = filesObject[id];
          if (file && typeof file.dataURL === 'string') {
            // Sanitize URL - remove escaped newlines and trim whitespace
            // JSON stores \n as literal characters, not actual newlines
            let cleanUrl = file.dataURL.replace(/\\n/g, '').replace(/\\r/g, '').trim();
            
            if (!cleanUrl.startsWith('data:image/') && !isDesktopApp) {
              processedFileIds.current.add(id);
              fileUrlMap.current.set(id, cleanUrl);
            }
            
            // Keep sanitized file
            sanitizedFiles[id] = { ...file, dataURL: cleanUrl };
          }
        });
      }

      return {
        elements: parsed.elements || [],
        appState: { ...safeAppState, theme: 'dark' },
        files: sanitizedFiles,
      };
    } catch (e) {
      console.error("Failed to parse initial drawing data", e);
      return null;
    }
  }, [drawing.id, drawing.data]);

  // initialData only seeds the mount, so data that did not come from this canvas (another member's save shown to a
  // viewer, or "Load latest") is pushed into the scene (BUG-023). Runs before the effect below resets lastDataRef.
  useEffect(() => {
    if (!excalidrawAPI || !initialData || drawing.data === lastDataRef.current) return;
    // The loaded scene echoes back through onChange; it is not a new edit to save.
    lastContentKeyRef.current = sceneContentKey(initialData.elements, initialData.files, excalidrawAPI.getAppState());
    excalidrawAPI.addFiles(Object.values(initialData.files));
    excalidrawAPI.updateScene({ elements: initialData.elements });
  }, [excalidrawAPI, initialData]);

  useEffect(() => {
    let timeoutId: NodeJS.Timeout;
    
    // Reset state on mount
    isMountedRef.current = true;
    isReady.current = false;
    lastDataRef.current = drawing.data;
    processedFileIds.current = new Set(); // Reset on drawing change

    // Mark as ready after a shorter delay
    timeoutId = setTimeout(() => {
      isReady.current = true;
    }, 500);

    return () => {
      isMountedRef.current = false;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [drawing.id, drawing.data]);

  // Save on unmount if there are changes
  useEffect(() => {
    return () => {
      // Use refs to avoid dependencies that cause this to run on every prop change
      if (excalidrawAPI && isReady.current) {
        const elements = excalidrawAPI.getSceneElements();
        if (!elements || elements.length === 0) return; // Don't save empty on unmount if it was ready

        const appState = excalidrawAPI.getAppState();
        const files = excalidrawAPI.getFiles();
        
        // Sanitize files map: Replace any Base64 with R2 URLs from our map if available (web mode only)
        const cleanFiles = { ...files };
        if (!isDesktopApp) {
          Object.keys(cleanFiles).forEach(id => {
            const mappedUrl = fileUrlMap.current.get(id);
            const currentFile = cleanFiles[id];
            if (mappedUrl && currentFile && typeof currentFile.dataURL === 'string' && currentFile.dataURL.startsWith('data:image/')) {
              // IMMUTABLE UPDATE: Clone the file object to avoid mutating live Excalidraw state
              cleanFiles[id] = { ...currentFile, dataURL: mappedUrl };
            }
          });
        }

        const { collaborators, ...safeAppState } = appState;
        const data = JSON.stringify({ elements, appState: safeAppState, files: cleanFiles });
        
        if (data !== lastDataRef.current && data !== '{"elements":[],"appState":{"theme":"dark"},"files":{}}' && data !== '{"elements":[],"appState":{"theme":"light"},"files":{}}') {
          onSaveRef.current({ ...drawingRef.current, data });
        }
      }
    };
  }, [excalidrawAPI]); // Only depend on API

  const handleChange = useCallback((elements: readonly any[], appState: any, files: any) => {
    // Guard: Component unmounted
    if (!isMountedRef.current) return;

    // Only report changes if the scene is ready and we're not currently processing files
    if (!isReady.current || isProcessingFiles.current) {
      // Seed once from the mounted scene; later not-ready windows may hold edits that still need saving.
      if (!isReady.current && lastContentKeyRef.current === null) lastContentKeyRef.current = sceneContentKey(elements, files, appState);
      return;
    }

    const selectedIds = commentsEnabled && !compact
      ? Object.keys(appState?.selectedElementIds || {}).filter(id => appState.selectedElementIds[id] && elements.some(element => element.id === id && element.isDeleted !== true))
      : [];
    const nextSelectedId = selectedIds[0] ?? null;
    setSelectedCommentElementId(current => current === nextSelectedId ? current : nextSelectedId);

    // A view-only file reports no scene: panning must not mark it as edited or queue a save (DATA-004).
    if (isReadOnly) return;

    // Store the latest scene data for batched emission via rAF
    latestSceneRef.current = { elements: elements as any[], appState, files };

    // Schedule file processing with its own debounce (separate from scene throttle)
    scheduleFileProcessing(files);

    // Throttle via requestAnimationFrame — only emit the latest batch once per frame
    if (rAFIdRef.current === null) {
      rAFIdRef.current = requestAnimationFrame(() => {
        rAFIdRef.current = null;
        emitLatestScene();
      });
    }
  }, [commentsEnabled, compact, emitLatestScene, isReadOnly, scheduleFileProcessing]);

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
            className="absolute bottom-4 right-4 z-50 shadow-md"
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

function sceneContentKey(elements: readonly any[], files: any, appState: any): string {
  return JSON.stringify([elements, Object.keys(files || {}).sort(), appState?.viewBackgroundColor ?? null]);
}
