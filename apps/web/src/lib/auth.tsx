import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  hasAnyPermission,
  type AuthSession,
  type LoginResponse,
  type PermissionKey,
  type RegisterInput,
  type TokenResponse,
} from '@splec/shared';
import {
  api,
  getAccessTokenExpiresAt,
  onAccessTokenChange,
  refreshAccessToken,
  setAccessToken,
  setSessionExpiredHandler,
} from './api';

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

export type LoginResult = { mfaRequired: true; mfaToken: string } | { mfaRequired: false };

export interface AuthContextValue {
  status: AuthStatus;
  session: AuthSession | null;
  login: (email: string, password: string) => Promise<LoginResult>;
  verifyMfa: (mfaToken: string, code: string) => Promise<AuthSession>;
  register: (input: RegisterInput) => Promise<AuthSession>;
  /** Store a token obtained elsewhere (invitation accept, company creation) and load the session. */
  signInWithToken: (token: TokenResponse) => Promise<AuthSession>;
  logout: () => Promise<void>;
  switchTenant: (tenantId: string) => Promise<AuthSession>;
  refreshSession: () => Promise<AuthSession | null>;
  can: (...perms: PermissionKey[]) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Refresh this long before the access token expires. */
const REFRESH_LEEWAY_MS = 60_000;

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [session, setSession] = useState<AuthSession | null>(null);
  const bootstrapped = useRef(false);

  const clear = useCallback(() => {
    setAccessToken(null);
    setSession(null);
    setStatus('anonymous');
    queryClient.clear();
  }, [queryClient]);

  const loadSession = useCallback(async (): Promise<AuthSession> => {
    const me = await api.get<AuthSession>('/auth/me');
    setSession(me);
    setStatus('authenticated');
    return me;
  }, []);

  const signInWithToken = useCallback(
    async (token: TokenResponse) => {
      setAccessToken(token);
      queryClient.clear();
      return loadSession();
    },
    [loadSession, queryClient],
  );

  // Bootstrap: silently exchange the refresh cookie for an access token.
  useEffect(() => {
    if (bootstrapped.current) return;
    bootstrapped.current = true;
    (async () => {
      const token = await refreshAccessToken();
      if (!token) {
        setStatus('anonymous');
        return;
      }
      try {
        await loadSession();
      } catch {
        setAccessToken(null);
        setStatus('anonymous');
      }
    })();
  }, [loadSession]);

  // When a refresh fails mid-session, drop to anonymous; route guards redirect to /login?next=…
  useEffect(() => {
    setSessionExpiredHandler(() => {
      setSession(null);
      setStatus('anonymous');
      queryClient.clear();
    });
    return () => setSessionExpiredHandler(null);
  }, [queryClient]);

  // Proactive refresh ~60s before the access token expires.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (expiresAt: number | null) => {
      if (timer) clearTimeout(timer);
      if (!expiresAt) return;
      const delay = Math.max(expiresAt - Date.now() - REFRESH_LEEWAY_MS, 5_000);
      timer = setTimeout(async () => {
        const token = await refreshAccessToken();
        if (!token) {
          setSession(null);
          setStatus('anonymous');
          queryClient.clear();
        }
      }, delay);
    };
    schedule(getAccessTokenExpiresAt());
    const unsubscribe = onAccessTokenChange((_token, expiresAt) => schedule(expiresAt));
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [queryClient]);

  const login = useCallback(
    async (email: string, password: string): Promise<LoginResult> => {
      const res = await api.post<LoginResponse>('/auth/login', { email, password });
      if (res.mfaRequired) return { mfaRequired: true, mfaToken: res.mfaToken };
      queryClient.clear();
      await signInWithToken({ accessToken: res.accessToken, expiresIn: res.expiresIn });
      return { mfaRequired: false };
    },
    [queryClient, signInWithToken],
  );

  const verifyMfa = useCallback(
    async (mfaToken: string, code: string) => {
      const token = await api.post<TokenResponse>('/auth/mfa/login', { mfaToken, code });
      queryClient.clear();
      return signInWithToken(token);
    },
    [queryClient, signInWithToken],
  );

  const register = useCallback(
    async (input: RegisterInput) => {
      const token = await api.post<TokenResponse>('/auth/register', input);
      queryClient.clear();
      return signInWithToken(token);
    },
    [queryClient, signInWithToken],
  );

  const logout = useCallback(async () => {
    try {
      await api.post<void>('/auth/logout', undefined, { skipRefresh: true });
    } catch {
      /* best effort — local session is cleared regardless */
    }
    clear();
  }, [clear]);

  const switchTenant = useCallback(
    async (tenantId: string) => {
      const token = await api.post<TokenResponse>('/auth/switch-tenant', { tenantId });
      setAccessToken(token);
      queryClient.clear();
      return loadSession();
    },
    [loadSession, queryClient],
  );

  const refreshSession = useCallback(async () => {
    try {
      return await loadSession();
    } catch {
      return null;
    }
  }, [loadSession]);

  const can = useCallback(
    (...perms: PermissionKey[]) => {
      if (!session) return false;
      if (perms.length === 0) return true;
      return hasAnyPermission(session.permissions, ...perms);
    },
    [session],
  );

  const value = useMemo<AuthContextValue>(
    () => ({ status, session, login, verifyMfa, register, signInWithToken, logout, switchTenant, refreshSession, can }),
    [status, session, login, verifyMfa, register, signInWithToken, logout, switchTenant, refreshSession, can],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** Returns the authenticated session; only use below <RequireAuth>. */
export function useSession(): AuthSession {
  const { session } = useAuth();
  if (!session) throw new Error('useSession requires an authenticated session');
  return session;
}

/** True when the user has ANY of the given permissions. */
export function usePermission(...perms: PermissionKey[]): boolean {
  return useAuth().can(...perms);
}

export function Can({
  perms,
  children,
  fallback = null,
}: {
  perms: PermissionKey[];
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const { can } = useAuth();
  return <>{can(...perms) ? children : fallback}</>;
}
