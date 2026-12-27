import { describe, expect, it, vi } from 'vitest';
import { describeTables, disk, open, openShop, page, saved, server, step, table, uploads, wait } from './workspace-test-page';

// BUG-204: an ERD that could not be loaded, in the real workspace.
const failures: [string, () => Response][] = [
  ['the server fails', () => Response.json({ error: 'Internal server error' }, { status: 500 })],
  ['the connection is lost', () => { throw new TypeError('Failed to fetch'); }],
  ['a proxy answers with a page', () => new Response('<html></html>')],
];
const drawnTable = () => step(() => page.workspace.addEntity());
const quiet = () => { vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {}); };

describe('BUG-204 an ERD that could not be loaded', () => {
  it.each(failures)('is not open, so nothing can be saved over it, when %s', async (_when, answer) => {
    quiet();
    await openShop();
    server.answer = answer;
    await open('blog');
    await wait(500);
    expect(page.workspace.diagramLoadFailure).toEqual({ uid: 'blog', reason: 'failed' });
    expect(page.workspace.activeDiagramId).toBeNull();
    expect(page.workspace.isERDItemLoading).toBe(false);
    await drawnTable();
    await wait(3000);
    expect(uploads('blog')).toEqual([]);
    expect(saved('blog')).toBe('posts(title)');
    expect(saved('shop')).toBe('users(email phone) orders(total)');
  });

  it('shows its tables once trying again works', async () => {
    quiet();
    await openShop();
    server.answer = failures[0][1];
    await open('blog');
    await wait(500);
    server.answer = null;
    await open('blog');
    await wait(500);
    expect(page.workspace.diagramLoadFailure).toBeNull();
    expect(describeTables(page.tables)).toBe('posts(title)');
  });

  it.each([
    ['does not exist', () => Response.json({ error: 'Diagram not found' }, { status: 404 })],
    ['is in the Trash', () => Response.json({ ...server.files.blog, is_deleted: true })],
  ])('is not found when the file %s', async (_when, answer) => {
    quiet();
    await openShop();
    server.answer = answer;
    await open('blog');
    await wait(500);
    expect(page.workspace.diagramLoadFailure).toEqual({ uid: 'blog', reason: 'missing' });
    expect(page.workspace.activeDiagramId).toBeNull();
  });

  it('still opens when it is really empty', async () => {
    await openShop();
    server.files.blog.entities = [];
    await open('blog');
    await wait(500);
    expect(page.workspace.activeDiagramId).toBe('blog');
    expect(page.workspace.diagramLoadFailure).toBeNull();
    await drawnTable();
    await wait(3000);
    expect(server.files.blog.entities).toHaveLength(1);
  });

  it('keeps its draft that was not sent yet, and opens it once the file loads', async () => {
    quiet();
    await openShop();
    const nodes = [{ id: 'drafts', type: 'entity', position: { x: 0, y: 0 }, data: table('drafts', 'title') }];
    const draft = { type: 'erd', id: 'blog', data: JSON.stringify({ nodes, edges: [] }), sync_pending: true, updated_at: 1, base_version: 1 };
    server.answer = failures[1][1];
    disk.drafts.set('erd:blog', draft);
    await open('blog');
    await wait(300);
    expect(page.workspace.diagramLoadFailure?.reason).toBe('failed');
    expect(disk.drafts.get('erd:blog').data).toBe(draft.data);
    server.answer = null;
    await open('blog');
    await wait(500);
    expect(describeTables(page.tables)).toBe('drafts(title)');
  });

  it.each(failures)('keeps the tables on screen when reloading the open file fails: %s', async (_when, answer) => {
    quiet();
    await openShop();
    server.answer = answer;
    await step(() => { void page.workspace.refreshActiveDocument(); });
    await wait(500);
    expect(describeTables(page.tables)).toBe('users(email phone) orders(total)');
    expect(page.workspace.activeDiagramId).toBe('shop');
    expect(page.workspace.diagramLoadFailure).toBeNull();
  });

  it('keeps the tables on screen when another tab saved the file and reading it again fails', async () => {
    quiet();
    const channels: any[] = [];
    vi.stubGlobal('BroadcastChannel', class extends EventTarget { constructor() { super(); channels.push(this); } postMessage() {} close() {} });
    await openShop();
    const isAnswered = vi.fn(failures[0][1]);
    server.answer = isAnswered;
    const event = new MessageEvent('message', { data: { type: 'DRAFT_UPDATED', payload: { type: 'erd', id: 'shop' } } });
    await step(() => { for (const channel of channels) { channel.onmessage?.(event); channel.dispatchEvent(event); } });
    await wait(500);
    expect(isAnswered).toHaveBeenCalled();
    expect(describeTables(page.tables)).toBe('users(email phone) orders(total)');
    expect(page.workspace.isRefreshing).toBe(false);
  });
});
