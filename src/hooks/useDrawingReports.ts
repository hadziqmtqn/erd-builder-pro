import { useCallback, useEffect, useRef } from 'react';
import { drawingContentKey, hasSameDrawingContent, isInlineImage, readDrawing, type DrawingScene } from '../lib/drawing-content';

/** While the user draws one long stroke, the canvas is looked at this often. The end of a stroke does not wait. */
const REPORT_INTERVAL = 500;
/** Content of the file that this canvas already shows; a report can come back after a newer one was made. */
const KNOWN_LIMIT = 5;

export interface UseDrawingReportsParams {
  excalidrawAPI: any;
  /** The content of the file: what it was opened with, what this canvas reported, or what replaced it. */
  data: string | undefined;
  /** Addresses of uploaded images by file id; they replace the inline copies in a report. */
  imageUrlsRef: React.MutableRefObject<Map<string, string>>;
  isReadOnly: boolean;
  onChange?: (data: string) => void;
}

/**
 * Carries changes between the canvas and the file (BUG-184). The canvas always has the newest strokes: they are reported
 * when a stroke ends, at least every 500 ms, and when the file or the tab closes. Only content that did not come from
 * this canvas is put into it, because that replaces everything on it, a stroke in progress included.
 */
export function useDrawingReports(params: UseDrawingReportsParams) {
  const { excalidrawAPI, data } = params;
  const paramsRef = useRef(params);
  paramsRef.current = params;

  const sceneRef = useRef<DrawingScene | null>(null); // what is on the canvas now
  const isPendingRef = useRef(false); // the canvas changed since it was last looked at
  // What another member would see. Panning or selecting alone is not saved, so it neither signals other editors nor
  // bumps the version under their next save (BUG-023). Null until Excalidraw shows the opened file.
  const reportedKeyRef = useRef<string | null>(null);
  const knownDataRef = useRef([data]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastLookRef = useRef(0);
  const isDrawingRef = useRef(false); // the pointer is down
  const isPushingRef = useRef(false);

  const forgetChange = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    isPendingRef.current = false;
  };

  const report = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene || !isPendingRef.current) return;
    if (paramsRef.current.data === undefined) {
      // The same file is being opened again and takes no change until its content is there.
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(report, REPORT_INTERVAL);
      return;
    }
    forgetChange();
    lastLookRef.current = Date.now();

    const files = { ...scene.files };
    for (const [id, file] of Object.entries(files)) {
      const url = paramsRef.current.imageUrlsRef.current.get(id);
      if (url && isInlineImage(file)) files[id] = { ...file, dataURL: url };
    }
    const key = drawingContentKey({ ...scene, files });
    if (key === reportedKeyRef.current) return;
    if (scene.elements.length === 0 && readDrawing(knownDataRef.current.at(-1))?.elements.length) {
      console.warn('Excalidraw reported empty state while we had data. Ignoring to prevent reset.');
      return;
    }
    const { collaborators, ...appState } = scene.appState;
    const content = JSON.stringify({ elements: scene.elements, appState, files });
    reportedKeyRef.current = key;
    knownDataRef.current = [...knownDataRef.current, content].slice(-KNOWN_LIMIT);
    paramsRef.current.onChange?.(content);
  }, []);

  /** Shows content that was loaded from elsewhere: another member's save, "Load latest" or a restored version. */
  const showNewContent = useCallback(() => {
    const { excalidrawAPI: api, data: content } = paramsRef.current;
    if (!api || content === undefined || reportedKeyRef.current === null) return;
    const known = knownDataRef.current, position = known.indexOf(content);
    if (position >= 0) {
      knownDataRef.current = known.slice(position);
      return;
    }
    const newest = known.at(-1);
    knownDataRef.current = [content];
    if (newest !== undefined && hasSameDrawingContent(newest, content)) return;
    const scene = readDrawing(content) ?? (content && content !== '[]' ? null : { elements: [], appState: {}, files: {} });
    if (!scene) return;

    // The canvas keeps its own inline copy of an image it already has; that one need not be uploaded again.
    for (const [id, file] of Object.entries(scene.files)) {
      if (!isInlineImage(file)) paramsRef.current.imageUrlsRef.current.set(id, file.dataURL);
    }
    const { viewBackgroundColor = api.getAppState().viewBackgroundColor } = scene.appState;
    isPushingRef.current = true;
    api.addFiles(Object.values(scene.files));
    api.updateScene({ elements: scene.elements, appState: { viewBackgroundColor } });
    isPushingRef.current = false;
    // The strokes that were not reported yet belong to the replaced content, and showing this one is no edit.
    forgetChange();
    reportedKeyRef.current = drawingContentKey({
      elements: api.getSceneElements(), appState: { viewBackgroundColor }, files: api.getFiles(),
    });
  }, []);

  useEffect(showNewContent, [excalidrawAPI, data]);

  /** Takes every update of the canvas. */
  const noteScene = useCallback((elements: readonly any[], appState: any, files: Record<string, any>) => {
    sceneRef.current = { elements, appState, files };
    if (isPushingRef.current) return;
    if (reportedKeyRef.current === null) {
      // Excalidraw first reports the file it opened. In an empty file that report can already have the first element.
      const opened = readDrawing(knownDataRef.current[0]);
      reportedKeyRef.current = drawingContentKey(opened ? sceneRef.current : { elements: [], appState, files: {} });
      const isReplaced = paramsRef.current.data !== knownDataRef.current[0];
      if (isReplaced) showNewContent();
      if (opened || isReplaced) return;
    }
    if (paramsRef.current.isReadOnly) return;

    isPendingRef.current = true;
    const isDrawing = appState?.cursorButton === 'down', hasEnded = isDrawingRef.current && !isDrawing;
    isDrawingRef.current = isDrawing;
    if (timerRef.current && !hasEnded) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    // Never in the update itself: the one in which the pointer goes up can come before the finished stroke.
    timerRef.current = setTimeout(report, hasEnded ? 0 : Math.max(0, lastLookRef.current + REPORT_INTERVAL - Date.now()));
  }, []);

  /** Reports the canvas as it is, also what Excalidraw changed in place and will only report with its next frame. */
  const reportNow = useCallback(() => {
    isPendingRef.current = !paramsRef.current.isReadOnly && reportedKeyRef.current !== null;
    report();
  }, []);

  useEffect(() => {
    // Before the workspace looks for unsaved work, which it does on the same events.
    window.addEventListener('beforeunload', reportNow, true);
    window.addEventListener('visibilitychange', reportNow, true);
    return () => {
      window.removeEventListener('beforeunload', reportNow, true);
      window.removeEventListener('visibilitychange', reportNow, true);
      // Excalidraw has emptied its own scene by now; the last one it reported is still whole.
      reportNow();
      forgetChange();
    };
  }, []);

  return { noteScene, reportNow };
}
