import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { elements, run, step, text } from '@/lib/testing-react';

const api = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiFetch: api.apiFetch }));

import { EntryProblem } from '@/components/entry/EntryPage';
import { Button } from '@/components/ui/button';
import { ConsentDetails, type AuthorizationDetails } from './login/ConsentDetails';
import { OAuthConsent } from './OAuthConsent';

const answer = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
const request = (scope = 'mcp:read'): AuthorizationDetails => ({
  authorization_id: 'a1', redirect_uri: 'http://localhost:53682/callback', scope, client: { id: 'c1', name: 'Claude Code' }, user: { id: 'u1', email: 'rani@toko.example' },
});
const assign = vi.fn();
const page = (search = '?authorization_id=a1') => ({ location: { search, assign } });
const find = (tree: ReactElement, type: unknown) => elements(tree).filter(element => element.type === type);
const problem = (tree: ReactElement) => find(tree, EntryProblem)[0]?.props;

/** The page loads the request and hands it to a component of its own, which is run on its own here. */
async function openRequest(scope?: string) {
  api.apiFetch.mockResolvedValueOnce(answer(200, request(scope)));
  const loaded = (await run(OAuthConsent, page())).result.current;
  const screen = await run(() => (loaded.type as (props: unknown) => ReactElement)(loaded.props), page());
  const press = (label: RegExp, settle = true) => step(() => {
    const pressed = find(screen.result.current, Button).find(button => label.test(text(button.props.children)))!.props.onClick();
    return settle ? pressed : undefined;
  });
  return { press, get tree() { return screen.result.current; }, get buttons() { return find(screen.result.current, Button).map(button => button.props); } };
}

beforeEach(() => { api.apiFetch.mockReset(); assign.mockReset(); });
afterEach(() => vi.unstubAllGlobals());

describe('ERD-014.23 MCP consent', () => {
  it('has no answer to give when the request cannot be loaded or the address has none', async () => {
    api.apiFetch.mockResolvedValueOnce(answer(404));
    const failed = (await run(OAuthConsent, page())).result.current;
    expect(problem(failed).title).toBe('This request could not be loaded');
    // An approved request cannot be loaded either, so the page does not know whether something was allowed.
    expect(problem(failed).text).toBe('Start the connection again from the app that sent you here.');
    expect(find(failed, Button)).toHaveLength(0);
    const empty = (await run(OAuthConsent, page(''))).result.current;
    expect(problem(empty).title).toBe('This request could not be loaded');
    expect(api.apiFetch).toHaveBeenCalledOnce();
  });

  it.each([['mcp:read', 'Allow read-only access', false], ['mcp:read mcp:write', 'Allow access', true]])(
    'shows the app, its address, the account and the scopes for %s', async (scope, allow, canWrite) => {
      const screen = await openRequest(scope);
      const details = find(screen.tree, ConsentDetails)[0];
      expect(details.props.canWrite).toBe(canWrite);
      const html = renderToStaticMarkup(details);
      for (const shown of ['Claude Code', 'http://localhost:53682/callback', 'rani@toko.example', scope]) expect(html).toContain(shown);
      expect(html.includes('It can also propose changes')).toBe(canWrite);
      expect(html).toContain(canWrite ? 'Delete files' : 'Change or delete anything');
      expect(screen.buttons.map(button => text(button.children))).toEqual(['Deny', allow]);
      expect(screen.buttons[0].className).toBe(screen.buttons[1].className);
    });

  it('names the button that the approval dialog really has', async () => {
    const { readFileSync } = await import('node:fs');
    const html = renderToStaticMarkup(find((await openRequest('mcp:read mcp:write')).tree, ConsentDetails)[0]);
    const name = html.match(/<strong[^>]*>([^<]+)<\/strong>/)![1];
    expect(readFileSync(new URL('./mcp/McpApprovalPrompt.tsx', import.meta.url), 'utf8')).toContain(name);
  });

  it.each([['Allow', 'approve'], ['Deny', 'deny']])('sends %s and leaves with the address of the server', async (label, action) => {
    const screen = await openRequest();
    api.apiFetch.mockResolvedValueOnce(answer(200, { redirect_url: 'http://localhost:53682/callback?code=1' }));
    await screen.press(new RegExp(label));
    expect(api.apiFetch).toHaveBeenLastCalledWith(`/api/oauth/authorizations/a1/${action}`, { method: 'POST' });
    expect(assign).toHaveBeenCalledWith('http://localhost:53682/callback?code=1');
    expect(screen.buttons.every(button => button.disabled)).toBe(true);
  });

  it('says that the answer was not sent, and lets the user try again', async () => {
    for (const failure of [() => Promise.reject(new TypeError('Failed to fetch')), () => Promise.resolve(answer(500)), () => Promise.resolve(answer(200))]) {
      const screen = await openRequest();
      api.apiFetch.mockImplementationOnce(failure);
      await screen.press(/Deny/);
      expect(problem(screen.tree).title).toBe('Your answer was not sent');
      expect(screen.buttons.some(button => button.disabled)).toBe(false);
    }
    expect(assign).not.toHaveBeenCalled();
  });

  it.each([[404, 'This request has expired'], [409, 'This request was already decided']])('ends a request that takes no answer any more (%s)', async (status, title) => {
    const screen = await openRequest();
    api.apiFetch.mockResolvedValueOnce(answer(status));
    await screen.press(/Allow/);
    expect(problem(screen.tree)).toMatchObject({ title, text: 'Start the connection again from Claude Code.' });
    expect(screen.buttons.every(button => button.disabled)).toBe(true);
  });
});
