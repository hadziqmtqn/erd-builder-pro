const REQUEST = 'drawing-export:request';

/** Asks the canvas of an open Drawing for its image export. The file row has the button, the canvas has the picture. */
export const requestDrawingExport = (uid: string): void => { window.dispatchEvent(new CustomEvent(REQUEST, { detail: uid })); };

export function onDrawingExportRequest(ids: readonly unknown[], handler: () => void): () => void {
  const answer = (event: Event) => { if (ids.some(id => id != null && String(id) === (event as CustomEvent<string>).detail)) handler(); };
  window.addEventListener(REQUEST, answer);
  return () => window.removeEventListener(REQUEST, answer);
}
