import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { ACTIVE_TEAM_KEY, apiFetch, clearAuthToken, isInstalledApp, setAuthToken } from '../lib/api';
import { forgetKnownFiles } from '../lib/known-files';
import { seedActiveTeamId } from './useTeams';
import { setDraftOwner } from '../lib/localPersistence';

type AuthContextValue = {
  isAuthenticated: boolean | null;
  user: any;
  isGuest: boolean;
  /** Login-free public demo: every visitor is a guest and there is no account to sign in to (ERD-012.1). */
  isPlayground: boolean;
  setUser: (user: any) => void;
  setIsAuthenticated: (auth: boolean | null) => void;
  checkAuth: () => Promise<void>;
  handleLogin: (userData?: any) => void;
  handleGuestLogin: () => void;
  handleLogout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

const PLAYGROUND_KEY = 'playground_mode';

function normalizeLocalUser(value: any) {
  if (!value) return value;
  return {
    ...value,
    isSuperAdmin: value.isSuperAdmin ?? value.is_super_admin ?? false,
    isSso: value.isSso ?? value.is_sso ?? false,
    mustChangePassword: value.mustChangePassword ?? value.must_change_password ?? false,
    activeTeamId: value.activeTeamId ?? value.active_team_id ?? null,
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [user, setUser] = useState<any>(null);
  // The next account must not see the file names of the one before it.
  useEffect(() => forgetKnownFiles, [user?.id]);
  const [isGuest, setIsGuest] = useState<boolean>(false);
  const [isPlayground, setIsPlayground] = useState<boolean>(false);
  const retryRef = useRef(0);
  // Drafts follow the signed-in user (CLD-012). Set during render so editors that read drafts in their first
  // effects already see the right owner; it only assigns a module value.
  setDraftOwner(isGuest || !isAuthenticated ? null : user?.id);

  const handleGuestLogin = useCallback(() => {
    setIsAuthenticated(true);
    setIsGuest(true);
    setUser({ id: 'guest', email: 'guest@local', name: 'Guest User' });
    sessionStorage.setItem('auth_mode', 'guest');
  }, []);

  const checkAuth = useCallback(async () => {
    if (sessionStorage.getItem('auth_mode') === 'guest') {
      setIsPlayground(sessionStorage.getItem(PLAYGROUND_KEY) === 'true');
      handleGuestLogin();
      return;
    }

    try {
      const res = await apiFetch('/api/me');
      if (res.ok) {
        const data = await res.json();
        if (data.authenticated) {
          // Store token from auto-login (desktop mode) or login response
          if (data.token) setAuthToken(data.token);
          setIsAuthenticated(true);
          setIsGuest(false);
          const normalizedUser = normalizeLocalUser(data.user);
          seedActiveTeamId(normalizedUser?.activeTeamId);
          setUser(normalizedUser);
          retryRef.current = 0;
          return;
        } else if (data.playground_mode) {
          // Never signed out in between: that would flash the login page and send a deep link to the Dashboard.
          clearAuthToken();
          sessionStorage.setItem(PLAYGROUND_KEY, 'true');
          setIsPlayground(true);
          handleGuestLogin();
          retryRef.current = 0;
          return;
        } else {
          setIsAuthenticated(false);
          setIsGuest(false);
          setUser(null);
          clearAuthToken();
        }
      } else if (res.status === 503) {
        // Database still initializing (desktop mode) — retry if transient.
        // If server signals db_error:true, the failure is permanent (ABI mismatch).
        const body = await res.json().catch(() => ({}));
        if (body.db_error) {
          console.error('[checkAuth] Permanent database error:', body.message);
          setIsAuthenticated(false);
          setIsGuest(false);
          setUser(null);
          clearAuthToken();
          return;
        }
        if (isInstalledApp() && retryRef.current < 30) {
          retryRef.current++;
          const delay = Math.min(1500 * Math.pow(1.3, retryRef.current - 1), 5000);
          setTimeout(() => checkAuth(), delay);
          return;
        }
        // After 30 retries (~60s), fall through to error state
        setIsAuthenticated(false);
        setIsGuest(false);
        setUser(null);
        clearAuthToken();
      } else {
        setIsAuthenticated(false);
        setIsGuest(false);
        setUser(null);
        clearAuthToken();
      }
      retryRef.current = 0;
    } catch (err) {
      const isLocalApp = isInstalledApp();
      // Installed local apps start the Node.js server asynchronously — retry
      // indefinitely with exponential backoff until it becomes reachable.
      // The server-side GET /api/me will auto-login once available.
      const maxRetries = isLocalApp ? Infinity : 3;
      if (retryRef.current < maxRetries) {
        retryRef.current++;
        const delay = isLocalApp
          ? Math.min(1500 * Math.pow(1.5, retryRef.current - 1), 10000)
          : 1500 * retryRef.current;
        setTimeout(() => checkAuth(), delay);
      }
    }
  }, [handleGuestLogin]);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    const handleUnauthorized = () => {
      setIsAuthenticated(false);
      setIsGuest(false);
      setUser(null);
    };

    window.addEventListener('auth:unauthorized', handleUnauthorized);
    return () => {
      window.removeEventListener('auth:unauthorized', handleUnauthorized);
    };
  }, []);

  const handleLogin = useCallback((userData?: any) => {
    const normalizedUser = normalizeLocalUser(userData);
    if (normalizedUser && !Boolean(normalizedUser.isSuperAdmin)) {
      try {
        if (normalizedUser.activeTeamId) localStorage.setItem(ACTIVE_TEAM_KEY, normalizedUser.activeTeamId);
        else localStorage.removeItem(ACTIVE_TEAM_KEY);
      } catch { /* ignore */ }
    }
    setIsAuthenticated(true);
    setIsGuest(false);
    sessionStorage.removeItem('auth_mode');
    if (normalizedUser) setUser(normalizedUser);
  }, []);

  const handleLogout = useCallback(async () => {
    clearAuthToken();
    try { localStorage.removeItem(ACTIVE_TEAM_KEY); } catch { /* ignore */ }
    if (isGuest) {
      setIsAuthenticated(false);
      setIsGuest(false);
      setUser(null);
      sessionStorage.removeItem('auth_mode');
      return;
    }

    try {
      const res = await apiFetch('/api/logout', { method: 'POST' });
      if (res.ok) {
        clearAuthToken();
        setIsAuthenticated(false);
        setIsGuest(false);
        setUser(null);
      }
    } catch (err) {
      console.error('Logout error:', err);
    }
  }, [isGuest]);

  return (
    <AuthContext.Provider
      value={{
        isAuthenticated,
        user,
        isGuest,
        isPlayground,
        setUser,
        setIsAuthenticated,
        checkAuth,
        handleLogin,
        handleGuestLogin,
        handleLogout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
