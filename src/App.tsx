import { Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { AccountMatchDialog } from './components/AccountMatchDialog';
import { lazy, Suspense, useRef, useEffect, useState, type ComponentType, type ReactNode } from 'react';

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
import { OpeningRoute, PageLoading } from './components/OpeningFile';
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

const PUBLIC_EDITORS: Record<string, ComponentType> = { notes: NoteEditorRoute, erd: DiagramEditorRoute, drawings: DrawingEditorRoute, flowchart: FlowchartEditorRoute };

/** The editors and the larger pages load their own code. */
function lazyRoute(element: ReactNode, fallback: ReactNode = <PageLoading />) {
  return <Suspense fallback={fallback}>{element}</Suspense>;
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

  const shareInfo = getSharePathInfo(location.pathname);
  const { publicData, forbiddenDoc, unlock } = usePublicDocument(shareInfo);

  // Auth loading
  if (isAuthenticated === null && !shareInfo) {
    return <AppInitialization type="init" />;
  }

  if (shareInfo && forbiddenDoc) {
    return (
      <ForbiddenView
        title={forbiddenDoc.title}
        message={forbiddenDoc.message}
        statusCode={forbiddenDoc.status}
        documentUid={shareInfo.uid}
        onSubmitToken={unlock}
        onReturn={() => (window.location.href = '/')}
      />
    );
  }

  // The workspace mounts only after the shared file has loaded, so mounting it cannot start the request again (BUG-142).
  if (shareInfo && !publicData) {
    return <AppInitialization type="public" />;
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

  // First of all: until the password is changed the server refuses every other request, the MCP consent included.
  if (user?.mustChangePassword) {
    return <ForcePasswordChange user={user} onComplete={setUser} />;
  }

  if (location.pathname === '/oauth/consent') {
    return <OAuthConsent />;
  }

  const PublicEditor = shareInfo && PUBLIC_EDITORS[shareInfo.type];

  // Main app
  return (
    <WorkspaceProvider
      isPublicView={Boolean(shareInfo)}
      publicData={publicData}
      handleLogout={handleLogout}
    >
      <Routes>
        <Route element={<AppLayout />}>
          {/* Table views */}
          <Route path="projects/:projectKey" element={<ProjectFilesRoute />} />
          <Route path="table/:feature" element={<LegacyTableRedirect />} />

          {/* Document editors */}
          <Route path="notes/:id" element={<CloudFeatureRoute capability="notes">{lazyRoute(<NoteEditorRoute />, <OpeningRoute type="notes" />)}</CloudFeatureRoute>} />
          <Route path="diagrams/:id" element={<CloudFeatureRoute capability="erd_builder">{lazyRoute(<DiagramEditorRoute />, <OpeningRoute type="erd" />)}</CloudFeatureRoute>} />
          <Route path="db-client/:id" element={<CloudFeatureRoute capability="desktop_only">{lazyRoute(<DbClientEditorRoute />)}</CloudFeatureRoute>} />
          <Route path="drawings/:id" element={<CloudFeatureRoute capability="drawings">{lazyRoute(<DrawingEditorRoute />, <OpeningRoute type="drawings" />)}</CloudFeatureRoute>} />
          <Route path="flowcharts/:id" element={<CloudFeatureRoute capability="flowcharts">{lazyRoute(<FlowchartEditorRoute />, <OpeningRoute type="flowchart" />)}</CloudFeatureRoute>} />

          {/* Public links open read-only, also for guests, so the visitor's own plan is not checked */}
          {PublicEditor && <Route path="view/:kind/:uid" element={lazyRoute(<PublicEditor />)} />}
          {PublicEditor && <Route path="share/:kind/:uid" element={lazyRoute(<PublicEditor />)} />}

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
