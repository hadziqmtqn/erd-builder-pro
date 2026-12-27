import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mounts, updates and unmounts the editor without a DOM: hooks keep their values, effects follow their dependencies.
const react = vi.hoisted(() => ({
  slots: [] as any[], cursor: 0, layoutEffects: [] as (() => void)[], effects: [] as (() => void)[],
}));
vi.mock('react', async original => {
  const memo = (create: () => unknown, deps?: unknown[]) => {
    const slot = react.cursor++, previous = react.slots[slot];
    if (previous && deps?.every((dep, index) => Object.is(dep, previous.deps[index]))) return previous.value;
    return (react.slots[slot] = { value: create(), deps }).value;
  };
  const effect = (queue: 'layoutEffects' | 'effects') => (run: () => unknown, deps?: unknown[]) => {
    const slot = react.cursor++, previous = react.slots[slot];
    if (previous && deps?.every((dep, index) => Object.is(dep, previous.deps[index]))) return;
    react.slots[slot] = { ...previous, deps };
    react[queue].push(() => { react.slots[slot].cleanup?.(); react.slots[slot].cleanup = run(); });
  };
  return {
    ...await original<typeof import('react')>(),
    useRef: (current: unknown) => react.slots[react.cursor++] ??= { current },
    useState: (initial: unknown) => {
      const slot = react.cursor++;
      if (!(slot in react.slots)) react.slots[slot] = initial;
      return [react.slots[slot], (next: any) => { react.slots[slot] = typeof next === 'function' ? next(react.slots[slot]) : next; }];
    },
    useCallback: (callback: unknown, deps: unknown[]) => memo(() => callback, deps),
    useMemo: memo,
    useEffect: effect('effects'),
    useLayoutEffect: effect('layoutEffects'),
  };
});
vi.mock('@excalidraw/excalidraw', () => ({ Excalidraw: 'excalidraw', WelcomeScreen: 'welcome',
  MainMenu: Object.assign(() => null, { DefaultItems: new Proxy({}, { get: () => 'item' }) }),
}));
vi.mock('../providers/WorkspaceContext', () => ({ useWorkspace: () => ({ resolvedTheme: 'dark', isGuest: false }) }));
vi.mock('@/components/diagram/DrawingCommentMarkers', () => ({ default: 'markers' }));
vi.mock('@/components/ui/button', () => ({ Button: 'button' }));
vi.mock('../lib/image-compression', () => ({ compressImage: vi.fn(async file => file) }));
vi.mock('../lib/api', () => ({ apiFetch: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

import { apiFetch } from '../lib/api';
import ExcalidrawEditor from './ExcalidrawEditor';

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const stroke = (id: string, points = 10, extra = {}) => ({ id, type: 'freedraw', points, version: 1, versionNonce: 1, updated: 1, isDeleted: false, ...extra });
const file = (...elements: any[]) => JSON.stringify({ elements, appState: { viewBackgroundColor: '#ffffff' }, files: {} });
/** The strokes and their lengths: a stroke with fewer points than drawn was cut. */
const strokesIn = (elements: readonly any[]) => elements.map(element => [element.id, element.points]);

function findEditor(node: any): any {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'excalidraw') return node.props;
  for (const child of [node.props?.children].flat(Infinity)) {
    const found = findEditor(child);
    if (found) return found;
  }
}

/** The editor over a small stand-in for Excalidraw that reports its scene on every change, as the real one does. */
function openEditor(data = file(stroke('stored')), props: Record<string, unknown> = {}) {
  let editor: any;
  const reports: string[] = [];
  const canvas = {
    elements: JSON.parse(data || '{}').elements ?? [] as any[], files: {} as any,
    appState: { cursorButton: 'up', scrollX: 0, viewBackgroundColor: '#ffffff', collaborators: new Map() } as any,
    pushes: 0,
    changed: () => editor.onChange(canvas.elements, { ...canvas.appState }, canvas.files),
  };
  const api = {
    getSceneElements: () => canvas.elements.filter((element: any) => !element.isDeleted),
    getAppState: () => canvas.appState,
    getFiles: () => canvas.files,
    addFiles: (files: any[]) => { for (const added of files) canvas.files[added.id] ??= added; },
    updateScene: ({ elements }: any) => { canvas.pushes++; canvas.elements = elements; canvas.changed(); },
  };
  const onChange = vi.fn((report: string) => { reports.push(report); });
  /** One render; its passive effects can run later than its layout effects, as in the browser. */
  const render = (content: string | undefined, { isPainted = true } = {}) => {
    react.cursor = 0;
    editor = findEditor(ExcalidrawEditor({ drawing: { id: 1, uid: 'a', title: 'A', data: content } as any, onChange, onDelete: vi.fn(), ...props }));
    react.layoutEffects.splice(0).forEach(run => run());
    if (isPainted) paint();
  };
  const paint = () => react.effects.splice(0).forEach(run => run());
  render(data);
  editor.excalidrawAPI(api);
  render(data);
  canvas.changed(); // Excalidraw first reports the file it opened
  return {
    canvas, reports, render, paint,
    reported: () => strokesIn(JSON.parse(reports.at(-1)!).elements),
    /** Draws a stroke of 100 ms, one point every 10 ms. */
    draw: async (id: string) => {
      canvas.appState.cursorButton = 'down';
      canvas.elements = [...canvas.elements, stroke(id, 0)];
      for (let points = 1; points <= 10; points++) {
        canvas.elements = [...canvas.elements.slice(0, -1), stroke(id, points)];
        canvas.changed();
        await wait(10);
      }
      canvas.appState.cursorButton = 'up';
      canvas.changed();
    },
    /** Excalidraw empties its scene before the editor's own cleanup runs. */
    close: () => { canvas.elements = []; react.slots.forEach(slot => slot?.cleanup?.()); },
  };
}

let listeners: EventTarget;
beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(react, { slots: [], cursor: 0, layoutEffects: [], effects: [] });
  listeners = new EventTarget();
  vi.stubGlobal('window', listeners);
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => setTimeout(callback, 16));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('BUG-184 strokes on the canvas', () => {
  it('reports a stroke as soon as it ends, also right after the file was opened', async () => {
    const { draw, reported } = openEditor();
    await draw('one');
    await wait(1);
    expect(reported()).toEqual([['stored', 10], ['one', 10]]);
  });

  it.each([0, 100, 300, 490, 600])('reports every stroke drawn %i ms after the one before', async pause => {
    const { canvas, draw, render, reports, reported } = openEditor();
    await wait(600);
    for (const id of ['one', 'two', 'three', 'four', 'five', 'six']) {
      await draw(id);
      await wait(1);
      expect(reported()).toEqual(strokesIn(canvas.elements));
      render(reports.at(-1)!); // the report comes back as the content of the file
      await wait(pause);
    }
    expect(canvas.pushes).toBe(0);
    expect(strokesIn(canvas.elements)).toEqual([['stored', 10], ...['one', 'two', 'three', 'four', 'five', 'six'].map(id => [id, 10])]);
  });

  it('reports at least every 500 ms during one long stroke', async () => {
    const { canvas, render, reports } = openEditor();
    await wait(600);
    canvas.appState.cursorButton = 'down';
    let drawn = 0, longest = 0;
    canvas.elements = [...canvas.elements, stroke('long', 0)];
    for (let time = 0; time < 5000; time += 10) {
      canvas.elements = [...canvas.elements.slice(0, -1), stroke('long', ++drawn)];
      canvas.changed();
      const before = reports.length;
      await wait(10);
      if (reports.length > before) render(reports.at(-1)!);
      const reportedPoints = reports.length ? JSON.parse(reports.at(-1)!).elements.at(-1).points : 0;
      longest = Math.max(longest, drawn - reportedPoints);
    }
    expect(longest).toBeLessThanOrEqual(51);
    expect(reports.length).toBeLessThanOrEqual(11);
    expect(canvas.pushes).toBe(0);
  });

  it('does not put an earlier report back while a newer one is on its way', async () => {
    const { canvas, draw, render, paint, reports } = openEditor();
    await wait(600);
    await draw('one');
    await wait(20);
    const first = reports.at(-1)!;
    render(first, { isPainted: false }); // the newer stroke is reported before the effects of this render run
    await draw('two');
    await wait(20);
    paint();
    expect(canvas.pushes).toBe(0);
    render(reports.at(-1)!);
    expect(strokesIn(canvas.elements)).toEqual([['stored', 10], ['one', 10], ['two', 10]]);
  });

  it('reports what is not reported yet when another file opens', async () => {
    const { canvas, close, reports, reported } = openEditor();
    await wait(600);
    canvas.elements = [...canvas.elements, stroke('typed', 10)]; // no pointer: for example text or the arrow keys
    canvas.changed();
    close();
    expect(reported()).toEqual([['stored', 10], ['typed', 10]]);
    const count = reports.length;
    await wait(2000);
    expect(reports).toHaveLength(count);
  });

  it('reports nothing when a canvas without changes closes', async () => {
    const { close, reports } = openEditor();
    await wait(600);
    close();
    expect(reports).toEqual([]);
  });

  it.each(['beforeunload', 'visibilitychange'])('reports a stroke in progress on %s, before the workspace looks for unsaved work', async event => {
    const { canvas, reports } = openEditor();
    await wait(600);
    canvas.appState.cursorButton = 'down';
    canvas.elements = [...canvas.elements, stroke('in progress', 4)];
    canvas.changed();
    let seen = 0;
    listeners.addEventListener(event, () => { seen = reports.length; });
    listeners.dispatchEvent(new Event(event));
    expect(seen).toBe(1);
  });

  it('includes the part of a stroke that Excalidraw has not reported yet when the tab closes', async () => {
    const { canvas, reported } = openEditor();
    await wait(600);
    canvas.elements = [...canvas.elements, stroke('in progress', 4)];
    canvas.changed();
    await wait(600);
    canvas.elements.at(-1).points = 8; // Excalidraw adds points in place and reports them with its next frame
    listeners.dispatchEvent(new Event('beforeunload'));
    expect(reported()).toEqual([['stored', 10], ['in progress', 8]]);
  });

  it('reports strokes drawn while an image uploads', async () => {
    let finish!: (response: Response) => void;
    vi.mocked(apiFetch).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const { canvas, draw, reported, reports } = openEditor();
    await wait(600);
    canvas.files.photo = { id: 'photo', mimeType: 'image/png', dataURL: 'data:image/png;base64,cG5n' };
    canvas.elements = [...canvas.elements, { id: 'image', type: 'image', fileId: 'photo' }];
    canvas.changed();
    await wait(600);
    expect(apiFetch).toHaveBeenCalledOnce();
    await draw('one');
    await wait(1);
    expect(reported().at(-1)).toEqual(['one', 10]);
    finish(new Response(JSON.stringify({ url: '/api/serve/photo.png' })));
    await wait(20);
    expect(JSON.parse(reports.at(-1)!).files.photo.dataURL).toBe('/api/serve/photo.png');
    const count = reports.length;
    canvas.appState.scrollX = 50; // panning afterwards is not an edit
    canvas.changed();
    await wait(1000);
    expect(reports).toHaveLength(count);
  });
});

describe('BUG-184 content from outside the canvas', () => {
  it('shows a restored version and does not report the older scene over it', async () => {
    const { canvas, render, reports } = openEditor();
    await wait(600);
    canvas.elements = [...canvas.elements, stroke('unreported', 3)];
    canvas.changed();
    render(file(stroke('restored')));
    await wait(2000);
    expect(strokesIn(canvas.elements)).toEqual([['restored', 10]]);
    expect(reports).toEqual([]);
  });

  it('reports the next stroke on top of a restored version', async () => {
    const { draw, render, reported } = openEditor();
    await wait(600);
    render(file(stroke('restored')));
    await draw('one');
    await wait(1);
    expect(reported()).toEqual([['restored', 10], ['one', 10]]);
  });

  it('reports a stroke that ends while the same file is opened again', async () => {
    const { canvas, draw, render, reports, reported } = openEditor();
    await wait(600);
    render(undefined); // its content is gone until it is loaded
    await draw('one');
    await wait(1200);
    expect(reports).toEqual([]);
    render(file(stroke('stored')));
    await wait(600);
    expect(reported()).toEqual([['stored', 10], ['one', 10]]);
    expect(canvas.pushes).toBe(0);
  });

  it('shows a file that is replaced by an empty version', async () => {
    const { canvas, render, reports } = openEditor();
    await wait(600);
    render('');
    await wait(1000);
    expect(canvas.elements).toEqual([]);
    expect(reports).toEqual([]);
  });

  it('opens a file without reporting it, also when Excalidraw marks an image it could not load', async () => {
    const { canvas, reports } = openEditor(file({ id: 'image', type: 'image', fileId: 'photo', status: 'saved', version: 3 }));
    await wait(700);
    canvas.elements = canvas.elements.map((element: any) => ({ ...element, status: 'error', version: 4, versionNonce: 9, updated: 9 }));
    canvas.changed();
    await wait(2000);
    expect(reports).toEqual([]);
  });

  it('never reports from a read-only canvas', async () => {
    const { canvas, close, draw, reports } = openEditor(undefined, { isReadOnly: true });
    await wait(600);
    await draw('one');
    canvas.changed();
    await wait(1000);
    close();
    expect(reports).toEqual([]);
  });
});
