/** What a Drawing file holds, as Excalidraw reads and reports it. */
export interface DrawingScene {
  elements: readonly any[];
  appState: any;
  files: Record<string, any>;
}

export const isInlineImage = (file: any) => typeof file?.dataURL === 'string' && file.dataURL.startsWith('data:image/');

/** The scene of a saved Drawing, or null when the file is empty or cannot be read. */
export function readDrawing(data: string | null | undefined): DrawingScene | null {
  if (!data || data === '[]') return null;
  try {
    const parsed = JSON.parse(data);
    const { collaborators, ...appState } = parsed.appState || {};
    const files: Record<string, any> = {};
    for (const [id, file] of Object.entries<any>(parsed.files || {})) {
      if (typeof file?.dataURL !== 'string') continue;
      // Some older files hold image addresses with a line break written out as text.
      files[id] = { ...file, dataURL: file.dataURL.replace(/\\n/g, '').replace(/\\r/g, '').trim() };
    }
    return { elements: parsed.elements || [], appState, files };
  } catch (error) {
    console.error('Failed to parse drawing data', error);
    return null;
  }
}

/**
 * What another member would see of a scene. Panning and selecting change nothing here (BUG-023), nor does what
 * Excalidraw updates by itself, such as the status of an image that could not be loaded.
 */
export function drawingContentKey({ elements, appState, files }: DrawingScene): string {
  return JSON.stringify([
    elements.filter(element => !element.isDeleted)
      .map(({ version, versionNonce, updated, status, isDeleted, ...content }) => content),
    Object.keys(files ?? {}).sort().map(id => [id, isInlineImage(files[id])]),
    appState?.viewBackgroundColor ?? null,
  ]);
}

function contentKeyOf(data: string): string | null {
  try {
    const { elements = [], appState = {}, files = {} } = JSON.parse(data || '{}');
    return drawingContentKey({ elements, appState, files });
  } catch {
    return null;
  }
}

/** Compares two saved Drawings by what they show: the server signs image URLs again on every load, so the texts differ. */
export function hasSameDrawingContent(first: string, second: string): boolean {
  if (first === second) return true;
  const key = contentKeyOf(first);
  return key !== null && key === contentKeyOf(second);
}

/**
 * The content to show after a reload. One that only brings back what was stored before the newest strokes, or that
 * failed (`null`), must not replace them; anything else really replaced the file (BUG-184).
 */
export function reloadedDrawingData(current: string | undefined, loaded: string | null, stored: (string | undefined)[]): string {
  if (current === undefined) return loaded ?? '';
  if (loaded === null) return current;
  // Same strokes: the loaded copy has the image addresses that are valid longest.
  if (hasSameDrawingContent(current, loaded)) return loaded;
  return stored.some(data => data !== undefined && hasSameDrawingContent(data, loaded)) ? current : loaded;
}
