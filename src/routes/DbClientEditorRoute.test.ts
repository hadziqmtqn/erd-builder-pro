import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ cursor: 0, slots: [] as any[], effects: [] as any[], mode: 'data', api: vi.fn(), setNodes: vi.fn(), setEdges: vi.fn(), breadcrumb: vi.fn(), viewport: vi.fn(), cache: new Map(), error: vi.fn(), userId: 'qa', loadLayoutAgain: vi.fn() }));
vi.mock('react', async importOriginal => ({ ...await importOriginal<any>(),
  useState: (initial: any) => { const i = mock.cursor++; if (!(i in mock.slots)) mock.slots[i] = typeof initial === 'function' ? initial() : initial; return [mock.slots[i], (value: any) => { mock.slots[i] = typeof value === 'function' ? value(mock.slots[i]) : value; }]; },
  useRef: (value: any) => { const i = mock.cursor++; return mock.slots[i] ??= { current: value }; },
  useCallback: (callback: any) => callback,
  useEffect: (effect: any) => { mock.effects.push(effect); },
}));
vi.mock('react-router-dom', () => ({ useParams: () => ({ id: 'qa-client' }), useSearchParams: () => [new URLSearchParams(`tab=${mock.mode}`), vi.fn()], useOutletContext: () => ({ loadDbClientAgain: mock.loadLayoutAgain }) }));
vi.mock('@xyflow/react', () => ({ ReactFlowProvider: 'provider', useNodesState: () => [[], mock.setNodes, vi.fn()], useEdgesState: () => [[], mock.setEdges, vi.fn()], useReactFlow: () => ({ setViewport: mock.viewport, getNodes: () => [], getViewport: () => ({}), fitView: vi.fn() }) }));
vi.mock('@/lib/api', () => ({ apiFetch: (...args: any[]) => mock.api(...args), getAuthToken: () => 'qa-session' }));
vi.mock('@/providers/WorkspaceProvider', () => ({ useWorkspace: () => ({ user: { id: mock.userId }, setBreadcrumbLabel: mock.breadcrumb }) }));
vi.mock('@/hooks/useImageExporter', () => ({ useImageExporter: () => ({ handleExportImage: vi.fn() }) }));
vi.mock('@/hooks/useDataViewerHelpers', () => ({ getSchemaCache: (id: number) => mock.cache.get(id), setSchemaCache: (id: number, value: any) => mock.cache.set(id, value) }));
vi.mock('@/lib/go-to-table', () => ({ useGoToTable: () => {} }));
vi.mock('sonner', () => ({ toast: { error: (...args: any[]) => mock.error(...args) } }));
vi.mock('@/components/views/ERDView', () => ({ ERDView: 'erd' }));
vi.mock('@/components/modals/RelationshipPropertiesModal', () => ({ RelationshipPropertiesModal: 'modal' }));
vi.mock('@/components/ProjectFileTabs', () => ({ ProjectFileTabs: 'tabs' }));
vi.mock('@/components/db-connect/DataViewer', () => ({ DataViewer: 'data-viewer' }));
vi.mock('@/components/db-connect/DataQueryView', () => ({ DataQueryView: 'query' }));
vi.mock('@/components/db-connect/DataViewerModeToolbar', () => ({ DataViewerModeToolbar: 'toolbar' }));
import { FileLoadFailed } from '@/components/FileLoadFailed';
import { DbClientEditorRoute } from './DbClientEditorRoute';

const document = { uid: 'qa-client', catalog_id: 42, name: 'Synthetic', data: {} };
const response = (data: any) => ({ ok: true, json: async () => data });
const notFound = () => Response.json({ error: 'DB Client not found' }, { status: 404 });
const render = () => { mock.cursor = 0; mock.effects = []; const route = DbClientEditorRoute(); return (route.props.children.type as any)(route.props.children.props); };
const findElement = (type: string, node: any, depth = 0): any => node?.type === type ? node
  : depth < 8 && node?.props ? [node.props.children].flat().map(child => findElement(type, child, depth + 1)).find(Boolean) : undefined;
beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks(); mock.cursor = 0; mock.slots = []; mock.effects = []; mock.mode = 'data'; mock.userId = 'qa'; mock.cache.clear();
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('mounts Data after document authorization without waiting for the entire database schema', async () => {
  mock.api.mockResolvedValue(response(document));
  render(); mock.effects[1](); await vi.runAllTimersAsync();
  const page = render();
  expect(page.props.children[2].props.children.props.connectionId).toBe(42);
  expect(mock.api.mock.calls.map(call => call[0])).toEqual(['/api/db-clients/qa-client']);
  expect(mock.setNodes).not.toHaveBeenCalled();
});

it('loads ERD schema on demand and ignores a late response after leaving ERD', async () => {
  mock.api.mockResolvedValueOnce(response(document));
  render(); mock.effects[1](); await vi.runAllTimersAsync();
  let complete!: (value: any) => void;
  mock.api.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
  mock.mode = 'erd'; render(); const cleanup = mock.effects[0]();
  expect(mock.api.mock.calls.at(-1)?.[0]).toBe('/api/catalogs/42/schema');
  cleanup(); complete(response({ schema: [], dbType: 'postgresql' })); await vi.runAllTimersAsync();
  expect(mock.cache.size).toBe(0); expect(mock.setNodes).not.toHaveBeenCalled();
  expect(mock.error).not.toHaveBeenCalled();
});

it('does not mount Data or read schema when document authorization fails', async () => {
  mock.api.mockResolvedValue(notFound());
  render(); mock.effects[1](); await vi.runAllTimersAsync();
  expect(render()).toMatchObject({ type: FileLoadFailed, props: { reason: 'missing' } });
  expect(mock.api.mock.calls.map(call => call[0])).toEqual(['/api/db-clients/qa-client']);
  expect(mock.setNodes).not.toHaveBeenCalled();
});

it('says "not found" for a DB Client in the Trash too', async () => {
  mock.api.mockResolvedValue(response({ ...document, is_deleted: true }));
  render(); mock.effects[1](); await vi.runAllTimersAsync();
  expect(render()).toMatchObject({ type: FileLoadFailed, props: { reason: 'missing' } });
});

it.each<[string, () => Promise<any>]>([
  ['HTTP 500', async () => Response.json({ error: 'Failed to fetch DB Client' }, { status: 500 })],
  ['HTTP 429', async () => Response.json({ error: 'Too many requests' }, { status: 429 })],
  ['a lost connection', async () => { throw new TypeError('Failed to fetch'); }],
  ['an answer that cannot be read', async () => new Response('<html>')],
])('offers "Try again" after %s and then opens the DB Client (BUG-227)', async (_, answer) => {
  mock.api.mockImplementationOnce(answer);
  render(); mock.effects[1](); await vi.runAllTimersAsync();
  const failed = render();
  expect(failed).toMatchObject({ type: FileLoadFailed, props: { kind: 'DB Client', reason: 'failed' } });

  mock.api.mockResolvedValueOnce(response(document));
  failed.props.onRetry();
  expect(render().props.children.props.children).toBe('Opening the database');
  await vi.runAllTimersAsync();
  expect(render().props.children[2].props.children.props.connectionId).toBe(42);
  expect(mock.breadcrumb).toHaveBeenLastCalledWith('Synthetic');
  expect(mock.loadLayoutAgain).toHaveBeenCalledTimes(1);
});

it('ignores a failure that arrives after the DB Client was left (BUG-227)', async () => {
  let fail!: (value: any) => void;
  mock.api.mockReturnValueOnce(new Promise(resolve => { fail = resolve; }));
  render(); const leave = mock.effects[1](); await vi.runAllTimersAsync();
  leave(); fail(notFound()); await vi.runAllTimersAsync();
  expect(render().props.children.props.children).toBe('Opening the database');
});

it('closes the DB Client of the previous user when it cannot be loaded for the next one', async () => {
  mock.api.mockResolvedValueOnce(response(document));
  render(); const leave = mock.effects[1](); await vi.runAllTimersAsync();
  leave(); mock.userId = 'next';
  mock.api.mockResolvedValueOnce(Response.json({}, { status: 500 }));
  render(); mock.effects[1](); await vi.runAllTimersAsync();
  expect(render()).toMatchObject({ type: FileLoadFailed, props: { reason: 'failed' } });
});

it('reuses schema already read by Data and preserves the canvas on a mode round-trip', async () => {
  mock.api.mockResolvedValueOnce(response(document));
  render(); mock.effects[1](); await vi.runAllTimersAsync();
  mock.cache.set(42, { schema: [], dbType: 'mysql' });
  mock.mode = 'erd'; render(); mock.effects[0](); await vi.runAllTimersAsync();
  expect(mock.setNodes).toHaveBeenCalledTimes(1);
  mock.mode = 'data'; render(); mock.effects[0]();
  mock.mode = 'erd'; render(); mock.effects[0](); await vi.runAllTimersAsync();
  expect(mock.setNodes).toHaveBeenCalledTimes(1);
  expect(mock.api).toHaveBeenCalledTimes(1);
});

it('keeps the merged canvas on an ERD → Data → ERD round trip after a database Sync is applied', async () => {
  mock.api.mockResolvedValueOnce(response(document));
  render(); mock.effects[1](); await vi.runAllTimersAsync();
  mock.cache.set(42, { schema: [], dbType: 'mysql' });
  mock.mode = 'erd'; render(); mock.effects[0](); await vi.runAllTimersAsync();
  const synced = { schema: [{ table_name: 'users' }], dbType: 'mysql' };
  mock.cache.set(42, synced); // ERDView stores the Sync result only when the merge is accepted.
  findElement('erd', render()).props.onDatabaseSchemaApplied([], [], synced);
  mock.mode = 'data'; render(); mock.effects[0]();
  mock.mode = 'erd'; render(); mock.effects[0](); await vi.runAllTimersAsync();
  expect(mock.setNodes).toHaveBeenCalledTimes(1);
});

it('opens and closes its own connector modal, without the app-wide one, when a relationship is clicked (BUG-128)', async () => {
  mock.api.mockResolvedValueOnce(response(document));
  render(); mock.effects[1](); await vi.runAllTimersAsync();
  mock.cache.set(42, { schema: [], dbType: 'mysql' });
  mock.mode = 'erd';
  const page = render();
  expect(findElement('modal', page).props.isOpen).toBe(false);
  findElement('erd', page).props.onEdgeClick({}, { id: 'edge-1' });
  const modal = findElement('modal', render()).props;
  expect(modal).toMatchObject({ isOpen: true, moveOnly: true });
  modal.onOpenChange(false);
  expect(findElement('modal', render()).props.isOpen).toBe(false);
});

it('saves the view that Fit View glides to, not one from the middle of the glide (ERD-014.3)', async () => {
  mock.api.mockResolvedValue(response(document));
  render(); mock.effects[1](); await vi.runAllTimersAsync();
  mock.cache.set(42, { schema: [], dbType: 'mysql' });
  mock.mode = 'erd';
  const erd = findElement('erd', render()).props;
  const halfWay = { x: 5, y: 5, zoom: 0.7 }, fitted = { x: 10, y: 10, zoom: 0.4 };
  erd.onMoveEnd({ type: 'fit' }, fitted);
  erd.onMove(null, halfWay);
  await vi.runAllTimersAsync();
  expect(JSON.parse(mock.api.mock.lastCall![1].body).data.viewport).toEqual(fitted);

  const byHand = { x: 1, y: 2, zoom: 1 };
  erd.onMove({}, byHand); erd.onMoveEnd({}, byHand);
  await vi.runAllTimersAsync();
  expect(JSON.parse(mock.api.mock.lastCall![1].body).data.viewport).toEqual(byHand);
});
