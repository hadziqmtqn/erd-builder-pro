import { describe, expect, it } from 'vitest';
import { disk, server, describeTables, page, wait, step, root, openShop, clickRequired, rename, open, saved, uploads } from './workspace-test-page';

describe('BUG-199 an edit that waits for the auto-save', () => {
  describe.each([['signed in', false], ['as a guest', true]] as const)('%s', (_, isGuest) => {
    it.each(['/diagrams/blog', '/notes/plan', '/trash', '/'].flatMap(path => [[path, 'alone'], [path, 'with a click that waits in the table editor']]))('is saved when the route changes to %s, %s', async (path, edit) => {
      await openShop({ isGuest });
      await rename('email', 'mail');
      await wait(50);
      if (edit !== 'alone') await clickRequired('phone');
      await wait(50);
      await step(() => page.navigate(path));
      await wait(4000);
      expect(saved('shop')).toBe(`users(mail phone${edit === 'alone' ? '' : '!'}) orders(total)`);
      expect(saved('blog')).toBe('posts(title)');
      expect(uploads('blog')).toEqual([]);
    });
    it('is saved when the file list opens, and the file that opens next is left alone', async () => {
      await openShop({ isGuest });
      await rename('email', 'mail');
      await step(() => { void page.workspace.handleViewChange('erd', true); });
      await wait(1000);
      expect(saved('shop')).toBe('users(mail phone) orders(total)');
      await open('blog');
      await wait(3000);
      expect(describeTables(page.tables)).toBe('posts(title)');
      expect(uploads('blog')).toEqual([]);
    });
  });
  it.each([['is stored when its split-view pane closes', 'u1', 1], ['is not left for the next user after signing out', null, 0]])('%s', async (_, id, drafts) => {
    await openShop();
    await rename('email', 'mail');
    server.auth = { ...server.auth, user: { id } };
    await step(() => root.unmount());
    await wait(1000);
    expect(disk.drafts.size).toBe(drafts);
  });
});
