import { Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { AccountMatchDialog } from './components/AccountMatchDialog';
import { lazy, Suspense, useRef, useEffect, useState, type ReactNode } from 'react';

// Components
import { Login } from './components/Login';
import { ForbiddenView } from './components/views/ForbiddenView';
import { AppInitialization } from './components/layout/AppInitialization';
import { SettingsModal } from './components/modals/SettingsModal';
import { AboutDialog } from './components/modals/AboutDialog';

// Hooks
import { useAuth } from './hooks/useAuth';
import { usePublicDocument } from './hooks/usePublicDocument';

// Lib & Types
import { getSharePathInfo } from './lib/urlUtils';

// Providers
import { WorkspaceProvider } from './providers/WorkspaceProvider';

// Routes
import { AppLayout } from './routes/AppLayout';
import { NotFoundRoute } from './routes/NotFoundRoute';
import { DashboardRoute } from './routes/DashboardRoute';
import { OAuthConsent } from './components/OAuthConsent';
import { ForcePasswordChange } from './components/ForcePasswordChange';
import { CloudFeatureRoute } from './components/CloudFeatureRoute';
import { LegacyTableRedirect, ProjectFilesRoute } from './routes/ProjectFilesRoute';
import { loadDbmlCore } from './lib/dbml-core';

const NoteEditorRoute = lazy(() => import('./routes/NoteEditorRoute').then(module => ({ default: module.NoteEditorRoute })));
// The ERD canvas draws saved tables without the 15 MB DBML parser, so the route does not wait for it: ERDView
// loads it once the canvas is drawn (BUG-053), and DBML features and saves load it themselves (BUG-032).
const DiagramEditorRoute = lazy(() => import('./routes/DiagramEditorRoute').then(module => ({ default: module.DiagramEditorRoute })));
// The DB Client editor parses DBML synchronously, so its chunk waits for the lazily loaded parser (BUG-032).
const DbClientEditorRoute = lazy(() => Promise.all([import('./routes/DbClientEditorRoute'), loadDbmlCore()]).then(([module]) => ({ default: module.DbClientEditorRoute })));
const DrawingEditorRoute = lazy(() => import('./routes/DrawingEditorRoute').then(module => ({ default: module.DrawingEditorRoute })));
const FlowchartEditorRoute = lazy(() => import('./routes/FlowchartEditorRoute').then(module => ({ default: module.FlowchartEditorRoute })));
const TeamManagementRoute = lazy(() => import('./routes/TeamManagementRoute').then(module => ({ default: module.TeamManagementRoute })));
const TeamInventoryRoute = lazy(() => import('./routes/TeamInventoryRoute').then(module => ({ default: module.TeamInventoryRoute })));
const LibraryRoute = lazy(() => import('./routes/LibraryRoute').then(module => ({ default: module.LibraryRoute })));
const UserManagementRoute = lazy(() => import('./routes/UserManagementRoute').then(module => ({ default: module.UserManagementRoute })));
const AdminRoute = lazy(() => import('./routes/AdminRoute').then(module => ({ default: module.AdminRoute })));
const McpApprovalRoute = lazy(() => import('./routes/McpApprovalRoute').then(module => ({ default: module.McpApprovalRoute })));

function lazyRoute(element: ReactNode) {
  return <Suspense fallback={<div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">Opening file…</div>}>{element}</Suspense>;
}

function AppContent() {
  const { isAuthenticated, user, setUser, isGuest, handleLogin, handleGuestLogin, handleLogout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [aboutOpen, setAboutOpen] = useState(false);

  // Listen for native macOS menu events (emitted from Rust via Tauri)
  useEffect(() => {
    let unlistenAbout: () => void;
    let unlistenCheckUpdate: () => void;

    const isTauri = typeof window !== 'undefined' &&
      !!((window as any).__TAURI__ || (window as any).__TAURI_INTERNALS__);

    if (!isTauri) return;

    const setup = async () => {
      const { listen } = await import('@tauri-apps/api/event');

      unlistenAbout = await listen<string>('menu-about', () => {
        setAboutOpen(true);
      });

      unlistenCheckUpdate = await listen<string>('menu-check-update', () => {
        window.dispatchEvent(new CustomEvent('menu-check-update', { detail: {} }));
      });
    };

    setup();

    return () => {
      unlistenAbout?.();
      unlistenCheckUpdate?.();
    };
  }, []);

  // When transitioning from unauthenticated → authenticated (user logs in),
  // navigate to dashboard to prevent stale URL from Guest mode or previous
  // session from restoring a file that doesn't exist in the new session.
  const wasUnauthenticatedRef = useRef(false);
  useEffect(() => {
    if (isAuthenticated === false) {
      wasUnauthenticatedRef.current = true;
    } else if (isAuthenticated === true && wasUnauthenticatedRef.current) {
      wasUnauthenticatedRef.current = false;
      if (location.pathname !== '/oauth/consent') navigate('/');
    }
  }, [isAuthenticated, location.pathname, navigate]);

  const { isPublicView, setIsPublicView, publicData, isPublicLoading, forbiddenDoc, fetchPublicDocument } = usePublicDocument(() => {});
  const shareInfo = getSharePathInfo();

  // Auth loading
  if (isAuthenticated === null && !shareInfo) {
    return <AppInitialization type="init" />;
  }

  if (isPublicLoading) {
    return <AppInitialization type="public" />;
  }

  // Forbidden document
  if (forbiddenDoc) {
    return (
      <ForbiddenView
        title={forbiddenDoc.title}
        message={forbiddenDoc.message}
        statusCode={forbiddenDoc.status}
        documentUid={shareInfo?.uid}
        onSubmitToken={async (t: string) => {
          if (shareInfo) {
            const s = await fetchPublicDocument(shareInfo.type, shareInfo.uid, undefined, undefined, t);
            if (s) sessionStorage.setItem(`share_token_${shareInfo.uid}`, t);
            else throw new Error('Invalid token');
          }
        }}
        onReturn={() => (window.location.href = '/')}
      />
    );
  }

  // Login
  if (!isAuthenticated && !shareInfo) {
    return (
      <Login
        onLogin={(userData?: any) => handleLogin(userData)}
        onGuestLogin={handleGuestLogin}
      />
    );
  }

  if (location.pathname === '/oauth/consent') {
    return <OAuthConsent />;
  }

  if (user?.mustChangePassword) {
    return <ForcePasswordChange user={user} onComplete={setUser} />;
  }

  // Main app
  return (
    <WorkspaceProvider
      isPublicView={isPublicView}
      publicData={publicData}
      isPublicLoading={isPublicLoading}
      forbiddenDoc={forbiddenDoc}
      fetchPublicDocument={fetchPublicDocument}
      setIsPublicView={setIsPublicView}
      handleLogout={handleLogout}
    >
      <Routes>
        <Route element={<AppLayout />}>
          {/* Table views */}
          <Route path="projects/:projectKey" element={<ProjectFilesRoute />} />
          <Route path="table/:feature" element={<LegacyTableRedirect />} />

          {/* Document editors */}
          <Route path="notes/:id" element={<CloudFeatureRoute capability="notes">{lazyRoute(<NoteEditorRoute />)}</CloudFeatureRoute>} />
          <Route path="diagrams/:id" element={<CloudFeatureRoute capability="erd_builder">{lazyRoute(<DiagramEditorRoute />)}</CloudFeatureRoute>} />
          <Route path="db-client/:id" element={<CloudFeatureRoute capability="desktop_only">{lazyRoute(<DbClientEditorRoute />)}</CloudFeatureRoute>} />
          <Route path="drawings/:id" element={<CloudFeatureRoute capability="drawings">{lazyRoute(<DrawingEditorRoute />)}</CloudFeatureRoute>} />
          <Route path="flowcharts/:id" element={<CloudFeatureRoute capability="flowcharts">{lazyRoute(<FlowchartEditorRoute />)}</CloudFeatureRoute>} />

          {/* Admin pages */}
          <Route path="trash" element={lazyRoute(<AdminRoute />)} />
          <Route path="library" element={lazyRoute(<LibraryRoute />)} />
          <Route path="teams/:id" element={lazyRoute(<TeamManagementRoute />)} />
          <Route path="team-workspaces" element={lazyRoute(<TeamInventoryRoute />)} />
          <Route path="users" element={lazyRoute(<UserManagementRoute />)} />
          <Route path="mcp/approvals/:id" element={lazyRoute(<McpApprovalRoute />)} />

          {/* Default: Dashboard */}
          <Route index element={<DashboardRoute />} />

          {/* 404 */}
          <Route path="*" element={<NotFoundRoute />} />
        </Route>
      </Routes>
      <SettingsModal />
      <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />
      <AccountMatchDialog user={isGuest ? null : user} />
    </WorkspaceProvider>
  );
}

export default function App() {
  return <AppContent />;
}
