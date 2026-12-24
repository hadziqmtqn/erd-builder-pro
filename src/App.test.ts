import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Outlet } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>,
  document: {} as Record<string, unknown>,
  workspace: vi.fn(),
}));
vi.mock('./hooks/useAuth', () => ({ useAuth: () => mocks.auth }));
vi.mock('./hooks/usePublicDocument', () => ({ usePublicDocument: () => mocks.document }));
vi.mock('./providers/WorkspaceProvider', () => ({
  WorkspaceProvider: (props: { children: ReactNode; isPublicView: boolean }) => { mocks.workspace(props.isPublicView); return props.children; },
}));
vi.mock('./routes/AppLayout', () => ({ AppLayout: () => createElement(Outlet) }));
vi.mock('./routes/DashboardRoute', () => ({ DashboardRoute: () => 'DASHBOARD' }));
vi.mock('./routes/NotFoundRoute', () => ({ NotFoundRoute: () => 'NOT FOUND' }));
vi.mock('./routes/ProjectFilesRoute', () => ({ ProjectFilesRoute: () => null, LegacyTableRedirect: () => null }));
vi.mock('./components/Login', () => ({ Login: () => 'LOGIN' }));
vi.mock('./components/OAuthConsent', () => ({ OAuthConsent: () => null }));
vi.mock('./components/ForcePasswordChange', () => ({ ForcePasswordChange: () => null }));
vi.mock('./components/AccountMatchDialog', () => ({ AccountMatchDialog: () => null }));
vi.mock('./components/modals/SettingsModal', () => ({ SettingsModal: () => null }));
vi.mock('./components/modals/AboutDialog', () => ({ AboutDialog: () => null }));
vi.mock('./components/layout/AppInitialization', () => ({ AppInitialization: ({ type }: { type: string }) => `LOADING ${type}` }));
vi.mock('./components/views/ForbiddenView', () => ({ ForbiddenView: ({ statusCode }: { statusCode: number }) => `FORBIDDEN ${statusCode}` }));

import App from './App';

function render(pathname: string) {
  vi.stubGlobal('window', { location: { pathname } });
  return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [pathname] }, createElement(App)));
}

beforeEach(() => {
  mocks.workspace.mockClear();
  mocks.auth = { isAuthenticated: false, user: null, isGuest: false };
  mocks.document = { publicData: { uid: 'u1' }, forbiddenDoc: null };
});
afterEach(() => vi.unstubAllGlobals());

// The editors are lazy, so the server render stops at their fallback.
it.each(['/view/diagram/u1', '/view/note/u1', '/view/drawing/u1', '/view/flowchart/u1', '/share/diagram/u1'])('opens %s in its editor, read-only, without signing in (BUG-142)', (path) => {
  expect(render(path)).toContain('Opening file…');
  expect(mocks.workspace).toHaveBeenCalledWith(true);
});

it('mounts the workspace only once the shared file has loaded, so it cannot restart the request', () => {
  mocks.document = { publicData: null, forbiddenDoc: null };
  expect(render('/view/note/u1')).toBe('LOADING public');
  expect(mocks.workspace).not.toHaveBeenCalled();
});

it('shows the refusal instead of the workspace', () => {
  mocks.document = { publicData: null, forbiddenDoc: { title: 'Access Denied', message: '', status: 401 } };
  expect(render('/view/note/u1')).toBe('FORBIDDEN 401');
  expect(mocks.workspace).not.toHaveBeenCalled();
});

it('keeps other paths as they were', () => {
  mocks.document = { publicData: null, forbiddenDoc: null };
  expect(render('/')).toBe('LOGIN');
  mocks.auth.isAuthenticated = true;
  expect(render('/')).toBe('DASHBOARD');
  expect(render('/view/unknown/u1')).toBe('NOT FOUND');
  expect(mocks.workspace).not.toHaveBeenCalledWith(true);
});
