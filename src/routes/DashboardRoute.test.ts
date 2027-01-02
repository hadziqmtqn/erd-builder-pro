import { act, Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({
  workspace: {} as Record<string, unknown>,
  recentRequests: 0,
  recent: (() => Response.json({ data: [] })) as () => Response | Promise<Response>,
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {}, useOutletContext: () => ({}) }));
vi.mock('../providers/WorkspaceProvider', () => ({ useWorkspace: () => app.workspace }));
vi.mock('../lib/guest-files', () => ({ loadGuestDashboard: async () => ({ recent: [], summaries: {} }) }));
vi.mock('../lib/api', () => ({
  isInstalledApp: () => false,
  apiFetch: async (path: string) => {
    if (path !== '/api/search/recent') return Response.json({});
    app.recentRequests++;
    return app.recent();
  },
}));

import { DashboardRoute } from './DashboardRoute';

function elements(node: ReactNode): ReactElement<any>[] {
  const found: ReactElement<any>[] = [];
  Children.forEach(node, child => {
    if (isValidElement<{ children?: ReactNode }>(child)) found.push(child, ...elements(child.props.children));
  });
  return found;
}

let drawn: ReactElement<any>[] = [];
/** The real Dashboard in real React. Its elements are read, not drawn, because there is no DOM here. */
function Dashboard() {
  drawn = elements(DashboardRoute());
  return null;
}

const names = (type: string, className: string) => drawn
  .filter(({ type: tag, props }) => tag === type && props.className === className).map(({ props }) => props.children);
const recentFiles = () => names('p', 'truncate text-sm font-medium').filter(name => name !== 'Shop' && name !== 'Blog');
const continueWorking = () => names('h2', 'truncate text-lg font-semibold');

const SHOP = { id: 1, name: 'Shop' };
const BLOG = { id: 2, name: 'Blog' };
const file = (id: number, name: string, project: object) => ({ id, name, type: 'notes', group: 'notes', project, updated_at: '2026-12-24T00:00:00Z' });
const ORDERS = file(1, 'Orders', SHOP);
const POSTS = file(2, 'Posts', BLOG);
const answerWith = (...files: object[]) => () => Response.json({ data: files });

let root: Root | undefined;
const show = (changes: Record<string, unknown> = {}) => act(async () => {
  app.workspace = { ...app.workspace, ...changes };
  root!.render(createElement(Dashboard));
});

/** Opens the Dashboard again, as a page load does. */
const open = async (changes: Record<string, unknown> = {}) => {
  await act(async () => root?.unmount());
  const noElement = { nodeType: 1, tagName: 'DIV', addEventListener() {}, removeEventListener() {}, ownerDocument: document };
  root = createRoot(noElement as unknown as HTMLElement);
  app.recentRequests = 0;
  await show(changes);
};
/** Holds every answer back, so a test decides when each one arrives. */
const holdAnswers = () => {
  const answers: ((...files: object[]) => Promise<void>)[] = [];
  app.recent = () => new Promise(resolve => {
    answers.push((...files) => act(async () => resolve(answerWith(...files)())));
  });
  return answers;
};

beforeEach(async () => {
  Object.assign(app, {
    recentRequests: 0,
    recent: answerWith(ORDERS, POSTS),
    workspace: {
      isGuest: false, user: { id: 'u1', email: 'a@example.com' }, teamScopeVersion: 0, isLoading: false, isProjectsLoading: false,
      projects: [SHOP, BLOG], notes: [], diagrams: [], drawings: [], flowcharts: [],
    },
  });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('document', new EventTarget());
  vi.stubGlobal('window', Object.assign(new EventTarget(), { HTMLIFrameElement: class {} }));
  await open();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  vi.unstubAllGlobals();
});

describe('BUG-158 Recent files and Continue working on an open Dashboard', () => {
  it('drop the files of a deleted Project', async () => {
    expect(recentFiles()).toEqual(['Orders', 'Posts']);
    expect(continueWorking()).toEqual(['Orders']);

    app.recent = answerWith(POSTS);
    await show({ projects: [BLOG] });

    expect(recentFiles()).toEqual(['Posts']);
    expect(continueWorking()).toEqual(['Posts']);
  });

  it('show a file that was added while the same Projects stayed, as an AI agent does', async () => {
    app.recent = answerWith(file(3, 'Invoices', SHOP), ORDERS, POSTS);
    await show({ projects: [SHOP, BLOG] });

    expect(recentFiles()).toEqual(['Invoices', 'Orders', 'Posts']);
    expect(continueWorking()).toEqual(['Invoices']);
  });

  it('keep the current files until the new ones arrive', async () => {
    let answer = (_response: Response) => {};
    app.recent = () => new Promise(resolve => { answer = resolve; });
    await show({ projects: [BLOG] });
    expect(recentFiles()).toEqual(['Orders', 'Posts']);

    await act(async () => answer(answerWith(POSTS)()));
    expect(recentFiles()).toEqual(['Posts']);
  });

  it('keep the current files when a refresh fails', async () => {
    app.recent = () => new Response(null, { status: 500 });
    await show({ projects: [SHOP, BLOG] });
    expect(recentFiles()).toEqual(['Orders', 'Posts']);
  });

  it('ask once per reload of the Projects, when it is done', async () => {
    expect(app.recentRequests).toBe(1);
    await show({ isProjectsLoading: true });
    expect(app.recentRequests).toBe(1);
    await show({ isProjectsLoading: false, projects: [SHOP, BLOG] });
    expect(app.recentRequests).toBe(2);
  });

  it('are requested at once and shown when the Projects are there, without waiting for a second answer', async () => {
    const answers = holdAnswers();
    await open({ isProjectsLoading: true, projects: [] });
    expect(app.recentRequests).toBe(1);

    await show({ isProjectsLoading: false, projects: [SHOP, BLOG] });
    await answers[0](ORDERS, POSTS);
    expect(recentFiles()).toEqual(['Orders', 'Posts']);
  });

  it('stay on screen while the Projects reload', async () => {
    await show({ isProjectsLoading: true });
    expect(recentFiles()).toEqual(['Orders', 'Posts']);
    expect(continueWorking()).toEqual(['Orders']);
  });

  it('ignore an older answer that arrives after a newer one', async () => {
    const answers = holdAnswers();
    await show({ projects: [SHOP, BLOG] });
    await show({ projects: [BLOG] });
    await answers[1](POSTS);
    await answers[0](ORDERS, POSTS);
    expect(recentFiles()).toEqual(['Posts']);
  });

  it('ignore an answer for the Team that was left', async () => {
    const answers = holdAnswers();
    await show({ projects: [SHOP, BLOG] });
    await show({ teamScopeVersion: 1, projects: [] });
    await answers[0](ORDERS, POSTS);
    expect(recentFiles()).toEqual([]);

    await answers[1](file(9, 'Plans', BLOG));
    expect(recentFiles()).toEqual(['Plans']);
  });

  it('never show the files of the Team that was left', async () => {
    app.recent = () => new Promise(() => {});
    await show({ teamScopeVersion: 1 });
    expect(recentFiles()).toEqual([]);
    expect(continueWorking()).toEqual([]);
  });
});
