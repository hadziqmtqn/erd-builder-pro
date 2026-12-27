import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const effects = vi.hoisted(() => [] as (() => void | (() => void))[]);
vi.mock('react', () => ({ useEffect: (effect: () => void) => { effects.push(effect); }, useRef: (current: unknown) => ({ current }) }));
const mocks = vi.hoisted(() => ({ api: vi.fn(), pending: vi.fn(), dismiss: vi.fn(), draft: null as any, deleteDraft: vi.fn(async () => {}) }));
vi.mock('../lib/api', () => ({ apiFetch: mocks.api }));
vi.mock('../lib/localPersistence', () => ({ localPersistence: { hasPendingSync: mocks.pending, getDraft: async () => mocks.draft, saveDraft: async () => {}, deleteDraft: mocks.deleteDraft } }));
vi.mock('sonner', () => ({ toast: { dismiss: mocks.dismiss } }));

import { ShownDocuments } from '../lib/shown-documents';
import { DraftType } from '../types';
import { useFocusSync, type UseFocusSyncParams } from './useFocusSync';

const MINUTE = 60_000;
let params: UseFocusSyncParams;
let shown: ShownDocuments;
let serverVersion: number;

/** The user leaves the tab for this long and comes back. */
async function comeBackAfter(ms: number) {
  window.dispatchEvent(new Event('blur'));
  vi.setSystemTime(Date.now() + ms);
  window.dispatchEvent(new Event('focus'));
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: 10 * MINUTE });
  vi.clearAllMocks();
  effects.length = 0;
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible', activeElement: null }));
  serverVersion = 1;
  mocks.api.mockImplementation(async () => Response.json({ version: serverVersion }));
  mocks.pending.mockResolvedValue(false);
  mocks.draft = null;
  shown = new ShownDocuments();
  shown.showServer(DraftType.ERD, 'e1', { version: 1 });
  params = {
    isOnline: true, isAuthenticated: true, isPublicView: false, isRefreshing: false, isSyncing: false, isLocalSaving: false,
    view: 'erd', activeDiagramId: 'e1', activeNoteUid: null, activeDrawingId: null, activeFlowchartId: null,
    selectNote: vi.fn(), selectDrawing: vi.fn(), selectFlowchart: vi.fn(), notes: [], drawings: [], flowcharts: [],
    setIsRefreshing: vi.fn(), getContentVersion: () => 0, lastSaveCallRef: { current: 0 }, shownDocuments: shown,
    refreshActiveDocument: vi.fn(async (unwanted?: () => boolean) => {
      if (!unwanted?.()) shown.showServer(DraftType.ERD, 'e1', { version: serverVersion });
    }),
  };
  useFocusSync(params);
  effects.forEach(effect => effect());
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('coming back to an open ERD (BUG-185)', () => {
  it('shows a teammate\'s change on the first return and on every later one', async () => {
    serverVersion = 2;
    await comeBackAfter(2 * MINUTE);
    expect(params.refreshActiveDocument).toHaveBeenCalledTimes(1);
    expect(mocks.dismiss).toHaveBeenCalledWith('conflict:erd:e1');
    serverVersion = 3;
    await comeBackAfter(3 * MINUTE);
    expect(params.refreshActiveDocument).toHaveBeenCalledTimes(2);
  });

  it('leaves the canvas and its Undo alone when nobody else saved', async () => {
    await comeBackAfter(2 * MINUTE);
    expect(mocks.api).toHaveBeenCalledWith('/api/diagrams/e1');
    expect(params.refreshActiveDocument).not.toHaveBeenCalled();
  });

  it('does not ask while an edit still has to be sent', async () => {
    mocks.pending.mockResolvedValue(true);
    serverVersion = 2;
    await comeBackAfter(2 * MINUTE);
    expect(mocks.api).not.toHaveBeenCalled();
    expect(params.refreshActiveDocument).not.toHaveBeenCalled();
  });

  it('keeps an edit made while the answer was on its way', async () => {
    mocks.api.mockImplementation(async () => {
      params.lastSaveCallRef.current = Date.now();
      return Response.json({ version: 2 });
    });
    await comeBackAfter(2 * MINUTE);
    expect(params.refreshActiveDocument).not.toHaveBeenCalled();
    expect(await shown.version(DraftType.ERD, 'e1')).toBe(1);
  });
});

describe.each([
  ['Note', DraftType.NOTES, 'notes', 'activeNoteUid', 'selectNote', 'notes'],
  ['Flowchart', DraftType.FLOWCHART, 'flowchart', 'activeFlowchartId', 'selectFlowchart', 'flowcharts'],
] as const)('coming back to an open %s (BUG-191)', (_name, type, view, active, select, list) => {
  it('loads it again based on the version its uploaded draft became, so an edit made meanwhile is not refused', async () => {
    // Loaded at version 5, edited and uploaded as version 6.
    shown.showServer(type, 'f1', { version: 5 });
    await shown.save(type, 'f1', 'mine', true);
    mocks.draft = { id: 'f1', type, data: 'mine', sync_pending: false, base_version: 6, updated_at: shown['shown'].get(`${type}:f1`)!.draftAt };
    mocks.deleteDraft.mockImplementationOnce(async () => { mocks.draft = null; });
    let basedOn: number | null = null;
    Object.assign(params, { view, activeDiagramId: null, [active]: 'f1', [list]: [{ uid: 'f1', updated_at: Date.now() + MINUTE }] });
    params[select] = vi.fn(async () => { basedOn = await shown.version(type, 'f1'); });
    effects.length = 0;
    useFocusSync(params);
    effects.forEach(effect => effect());
    await comeBackAfter(2 * MINUTE);
    expect(params[select]).toHaveBeenCalledOnce();
    expect(mocks.draft).toBeNull();
    expect(basedOn).toBe(6);
  });
});
