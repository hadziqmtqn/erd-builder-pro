import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notify } from '@/lib/notify';
import { newConnector } from '@/lib/flowchart-links';
import { run } from '@/lib/testing-react';
import { useFlowchartEdits } from './useFlowchartEdits';

vi.mock('@/lib/notify', () => ({ notify: { info: vi.fn(), error: vi.fn() } }));

const symbol = (id: string, data: Record<string, unknown> = {}) => ({ id, position: { x: 0, y: 0 }, data: { label: id, shape: 'rectangle', color: '#6b7280', ...data } });
const line = (source: string, target: string) => newConnector(`${source}-${target}`, { source, target, sourceHandle: 'bottom', targetHandle: 'top' });

async function open(nodes: any[], edges: any[] = []) {
  const content: any = {
    nodesRef: { current: nodes }, edgesRef: { current: edges }, undoToast: { tell: vi.fn() },
    apply: vi.fn((nextNodes, nextEdges) => { content.nodesRef.current = nextNodes; content.edgesRef.current = nextEdges; return 'saved'; }),
  };
  const hook = await run(() => useFlowchartEdits(content));
  return { content, edits: hook.result.current, ids: () => content.nodesRef.current.map((node: any) => node.id) };
}
beforeEach(() => vi.clearAllMocks());

describe('ERD-014.8 edits of a flowchart', () => {
  it('starts each edit from the newest content, also without a render in between', async () => {
    const { content, edits } = await open([symbol('a'), symbol('b')]);
    edits.updateSymbol('a', { label: 'Cart' });
    edits.updateSymbol('b', { label: 'Pay' });
    expect(content.nodesRef.current.map((node: any) => node.data.label)).toEqual(['Cart', 'Pay']);
  });
  it('gives back the save, and makes no step of Undo for a field that was left unchanged', async () => {
    const { content, edits } = await open([symbol('a')]);
    expect(edits.updateSymbol('a', { label: 'a' })).toBeUndefined();
    expect(edits.updateSymbol('gone', { label: 'x' })).toBeUndefined();
    expect(content.apply).not.toHaveBeenCalled();
    expect(edits.updateSymbol('a', { label: 'b' })).toBe('saved');
  });
  it('refuses a group title that another symbol has, in any case', async () => {
    const { content, edits } = await open([symbol('a', { section: 'Checkout' }), symbol('b')]);
    edits.renameGroup('b', 'checkout');
    expect(content.apply).not.toHaveBeenCalled();
    expect(notify.error).toHaveBeenCalledOnce();
    edits.renameGroup('a', 'checkout');
    expect(content.nodesRef.current[0].data.section).toBe('checkout');
  });
  it('does not connect a symbol with itself or twice with the same one, but allows the way back', async () => {
    const { content, edits } = await open([symbol('a'), symbol('b')], [line('a', 'b')]);
    expect(edits.connect('a', 'a')).toBeNull();
    expect(edits.connect('a', 'b')).toBeNull();
    expect(edits.connect('b', 'a')).toBe(content.edgesRef.current[1].id);
  });
  it('lets an end of a connector move to another side of the same symbol', async () => {
    const { content, edits } = await open([symbol('a'), symbol('b')], [line('a', 'b')]);
    edits.reconnect('a-b', { source: 'a', target: 'b', sourceHandle: 'right', targetHandle: 'left' });
    expect(content.edgesRef.current[0]).toMatchObject({ id: 'a-b', sourceHandle: 'right', targetHandle: 'left' });
  });
  it('also does so for a second connector between the same symbols, and for one that goes back to its own symbol', async () => {
    const twice = { ...line('a', 'b'), id: 'second' };
    const { content, edits } = await open([symbol('a'), symbol('b')], [line('a', 'b'), twice, line('a', 'a'), line('b', 'a')]);
    edits.reconnect('second', { source: 'a', target: 'b', sourceHandle: 'right', targetHandle: 'left' });
    edits.reconnect('a-a', { source: 'a', target: 'a', sourceHandle: 'right', targetHandle: 'top' });
    expect(content.edgesRef.current.map((edge: any) => edge.sourceHandle)).toEqual(['bottom', 'right', 'right', 'bottom']);
    edits.reconnect('b-a', { source: 'a', target: 'b', sourceHandle: 'right', targetHandle: 'left' });
    expect(content.edgesRef.current[3]).toMatchObject({ source: 'b', target: 'a' });
  });
  it('deletes the connectors of a symbol with it and says so', async () => {
    const { content, edits, ids } = await open([symbol('a'), symbol('b'), symbol('c')], [line('a', 'b'), line('b', 'c'), line('a', 'c')]);
    edits.deleteSymbols(['b']);
    expect(ids()).toEqual(['a', 'c']);
    expect(content.edgesRef.current.map((edge: any) => edge.id)).toEqual(['a-c']);
    expect(content.undoToast.tell).toHaveBeenCalledWith('b', 'deleted', expect.stringContaining('2 connectors'));
  });
  it('deletes a group and leaves the other symbols', async () => {
    const { edits, ids } = await open([symbol('a', { section: 'One' }), symbol('b'), symbol('c')], [line('a', 'b')]);
    edits.deleteGroup('One');
    expect(ids()).toEqual(['c']);
  });
});
