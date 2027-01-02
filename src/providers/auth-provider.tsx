"use client";

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  localSessionState,
  notifyRemoteKeyRejected,
  refreshSession,
  REMOTE_KEY_REJECTED_EVENT,
} from '@/lib/sdk-client';
import { dismissSessionToasts } from '@/lib/session-toasts';
import {
  login as sdkLogin,
  logout as sdkLogout,
  getCurrentUser as sdkGetCurrentUser,
  verifyTotp as sdkVerifyTotp,
  changePassword as sdkChangePassword,
  setupStatus as sdkSetupStatus,
} from '@artifact-keeper/sdk';
import type {
  LoginRequest,
  LoginResponse as SdkLoginResponse,
  TotpVerifyRequest,
  ChangePasswordRequest,
  SetupStatusResponse2 as SetupStatusResponse,
} from '@artifact-keeper/sdk';
import type { User, LoginResponse } from "@/types";
import { unwrap } from "@/lib/sdk-utils";
import { unwrapSignIn } from "@/lib/sign-in-guards";
import { clearSilentSsoAttempt, markSilentSsoAttempted } from "@/lib/silent-sso";
import { safeEndSessionUrl } from "@/lib/oidc-logout";
import {
  isOverloadError,
  isOverloadStatus,
  overloadRetryAfter,
  retryAfterSeconds,
  sessionRetryDelay,
} from "@/lib/api/overload";
import { SYSTEM_CONFIG_QUERY_KEY } from "./system-config-provider";

interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  mustChangePassword: boolean;
  passwordExpiresAt: string | null;
  setupRequired: boolean;
  setupPasswordHint: string | null;
  totpRequired: boolean;
  totpToken: string | null;
  login: (username: string, password: string) => Promise<boolean | "totp">;
  /**
   * Sign out. Resolves `true` when the browser is being sent to the OIDC
   * provider to end its session too (#1272); the caller should then not
   * navigate within the app.
   */
  logout: () => Promise<boolean>;
  refreshUser: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  clearMustChangePassword: () => void;
  verifyTotp: (code: string) => Promise<void>;
  /**
   * Show the TOTP step for a sign-in that stopped at the second factor
   * outside `login()`: LDAP login and the OIDC/SAML code exchange
   * (artifact-keeper#5484). Sets the same state `login()` sets for a "totp"
   * result, so the login page renders its TOTP form and `verifyTotp` redeems
   * the token.
   */
  beginTotpChallenge: (totpToken: string) => void;
  clearTotpRequired: () => void;
  /**
   * The active remote instance refused its stored API key while the local
   * session is valid (#1227). Requests to it return 401 until the key is
   * fixed or the user switches back to Local.
   */
  remoteKeyRejected: boolean;
  /**
   * The session check answered 503 or 429 even after the fetch layer's
   * retries (#1281): the server is shedding load, so whether anyone is
   * signed in is not known yet. `isLoading` stays true meanwhile, so guarded
   * pages wait instead of sending a signed-in user to /login, and the check
   * runs again after `retryInSeconds`. Null otherwise.
   */
  sessionUnavailable: { retryInSeconds: number } | null;
  /** Run the session check again now, while `sessionUnavailable` is set. */
  retrySessionCheck: () => void;
}

interface SessionUnavailable {
  retryInSeconds: number;
  /** Checks that have come back busy, starting at 0. */
  attempt: number;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function storeTokens(_response: LoginResponse): void {
  // Tokens are now stored as httpOnly cookies by the backend.
  // No localStorage needed for the local instance.
}

function clearTokens(): void {
  // Cookies are cleared by the backend's logout endpoint.
  // Clean up any legacy localStorage tokens.
  localStorage.removeItem("access_token");
  localStorage.removeItem("refresh_token");
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [passwordExpiresAt, setPasswordExpiresAt] = useState<string | null>(null);
  const [setupRequired, setSetupRequired] = useState(false);
  const [setupPasswordHint, setSetupPasswordHint] = useState<string | null>(null);
  const [totpRequired, setTotpRequired] = useState(false);
  const [totpToken, setTotpToken] = useState<string | null>(null);
  const [remoteKeyRejected, setRemoteKeyRejected] = useState(false);
  const [sessionUnavailable, setSessionUnavailable] = useState<SessionUnavailable | null>(null);
  const sessionCheckInFlight = useRef(false);

  useEffect(() => {
    const onRejected = () => setRemoteKeyRejected(true);
    window.addEventListener(REMOTE_KEY_REJECTED_EVENT, onRejected);
    return () => window.removeEventListener(REMOTE_KEY_REJECTED_EVENT, onRejected);
  }, []);

  const isAuthenticated = !!user;
  // Session-bound toasts, such as a failed repository deletion's Retry, go
  // with the session (#1228).
  useEffect(() => {
    if (!user) dismissSessionToasts();
  }, [user]);

  // The principal the cached queries were fetched under: a user id, or null
  // for anonymous. Starts as anonymous, which is what the app fetches as
  // before anyone signs in; initAuth records a cookie session it restores.
  const principalRef = useRef<string | null>(null);

  /**
   * Bring the query cache in line with a new principal (#844, #487).
   *
   * `GET /api/v1/system/config` answers anonymous callers with its public tier
   * and admins with extra fields, and the SystemConfigProvider fetches it once
   * at app start with a 10-minute staleTime. Signing in (password, TOTP, LDAP,
   * SSO callback, demo auto-login) or out without a reload must refetch it, or
   * the session keeps the payload of whoever was there before.
   *
   * Signing in invalidates every query, the #487 rule for auth-scoped data,
   * which refetches system-config with the rest while keeping the old payload
   * on screen until the new one lands. Becoming anonymous resets system-config
   * instead, so admin-tier fields are dropped at once rather than shown until
   * the anonymous refetch completes. `force` re-invalidates even when the id
   * is unchanged, for the explicit login paths that always did so.
   */
  const syncPrincipal = useCallback(
    async (next: string | null, force = false) => {
      const changed = principalRef.current !== next;
      principalRef.current = next;
      if (!changed && !force) return;
      if (next === null) {
        await queryClient.resetQueries({ queryKey: SYSTEM_CONFIG_QUERY_KEY, exact: true });
      } else {
        await queryClient.invalidateQueries();
      }
    },
    [queryClient]
  );

  /** Load the current user into state; returns its id, or null when signed out. */
  const loadUser = useCallback(async (): Promise<string | null> => {
    try {
      const data = await unwrap(sdkGetCurrentUser());
      const userData = data as unknown as User;
      setUser(userData);
      setPasswordExpiresAt(userData.password_expires_at ?? null);
      setMustChangePassword(!!userData.must_change_password);
      // Signed in (any path: local, LDAP, TOTP, SSO exchange): reset the
      // silent-SSO once-per-session guard so a later anonymous session can
      // probe afresh.
      clearSilentSsoAttempt();
      return userData.id;
    } catch (err) {
      if (isOverloadError(err)) {
        // Busy, not signed out (#1281). A signed-in user stays signed in;
        // with nobody signed in yet (a sign-in whose /auth/me was shed), wait
        // for the session check to come round instead of looking signed out.
        if (principalRef.current !== null) return principalRef.current;
        setIsLoading(true);
        setSessionUnavailable({
          attempt: 0,
          retryInSeconds: sessionRetryDelay(overloadRetryAfter(err), 0),
        });
        return null;
      }
      setUser(null);
      setPasswordExpiresAt(null);
      clearTokens();
      return null;
    }
  }, []);

  // Public: used by the SSO callback, LDAP login and the profile page. Only a
  // change of principal touches the query cache, so a profile refresh does not
  // refetch everything.
  const refreshUser = useCallback(async () => {
    await syncPrincipal(await loadUser());
  }, [loadUser, syncPrincipal]);

  const beginTotpChallenge = useCallback((token: string) => {
    setTotpRequired(true);
    setTotpToken(token);
  }, []);

  const login = useCallback(
    async (username: string, password: string): Promise<boolean | "totp"> => {
      const body: LoginRequest = { username, password };
      const data = await unwrapSignIn(sdkLogin({ body }));
      const loginData = data as unknown as SdkLoginResponse;

      if (loginData.totp_required && loginData.totp_token) {
        beginTotpChallenge(loginData.totp_token);
        return "totp"; // Don't redirect yet
      }

      storeTokens(loginData as unknown as LoginResponse);
      // #487: the anonymous session may have cached auth-scoped queries
      // (e.g. the repositories list returns only public repos when
      // unauthenticated), and system-config its public tier (#844).
      // Invalidate so they refetch under the new identity instead of showing
      // stale/empty data until a manual refresh.
      await syncPrincipal(await loadUser(), true);

      if (loginData.must_change_password) {
        setMustChangePassword(true);
        return true;
      }
      return false;
    },
    [beginTotpChallenge, loadUser, syncPrincipal]
  );

  const verifyTotp = useCallback(
    async (code: string) => {
      if (!totpToken) throw new Error("No TOTP token");
      const body: TotpVerifyRequest = { totp_token: totpToken, code };
      const data = await unwrap(sdkVerifyTotp({ body }));
      const tokenData = data as unknown as SdkLoginResponse;
      storeTokens(tokenData as unknown as LoginResponse);
      setTotpRequired(false);
      setTotpToken(null);
      // #487 / #844: refetch auth-scoped queries and system-config under the
      // now-authenticated identity.
      await syncPrincipal(await loadUser(), true);
      if (tokenData.must_change_password) {
        setMustChangePassword(true);
      }
    },
    [totpToken, loadUser, syncPrincipal]
  );

  const clearTotpRequired = useCallback(() => {
    setTotpRequired(false);
    setTotpToken(null);
  }, []);

  const logout = useCallback(async (): Promise<boolean> => {
    let endSessionUrl: string | null = null;
    try {
      // #1272: from backend 1.13.0 the body may carry `end_session_url`
      // (RP-initiated OIDC logout). 1.12.x answers an empty body, and a
      // failed request has no usable body: both sign out locally only.
      const { data, error } = await sdkLogout();
      if (!error) endSessionUrl = safeEndSessionUrl(data);
    } catch {
      // Ignore logout errors
    } finally {
      clearTokens();
      setUser(null);
      setMustChangePassword(false);
      setPasswordExpiresAt(null);
      // #1272: an explicit sign-out sets the silent-SSO guard, so no
      // invisible prompt=none round trip signs the user straight back in for
      // the rest of this browser session. Without RP-initiated logout the IdP
      // session lives on; with it, the guard still covers an IdP that kept
      // its session (a cancelled confirmation page). "Sign in with ..." on
      // /login is unaffected, and any sign-in clears the guard again.
      markSilentSsoAttempted();
      // #487 / security: drop every cached query so the next (anonymous or
      // next-user) session never sees the previous identity's private data.
      // system-config is reset rather than removed (#844): its observer lives
      // in SystemConfigProvider, which sits above this provider and does not
      // re-render on sign-out, so a removed query would leave it holding the
      // admin payload with nothing in the cache to refetch, now or after the
      // next login.
      queryClient.removeQueries({
        predicate: (q) => q.queryKey[0] !== SYSTEM_CONFIG_QUERY_KEY[0],
      });
      queryClient.getMutationCache().clear();
      // The reset drops the admin payload synchronously; the anonymous
      // refetch it starts is not awaited, so sign-out does not wait on it.
      void syncPrincipal(null, true);
    }
    // After the local state is gone: end the IdP session too. A top-level
    // navigation, as the end_session_endpoint expects (it reads the IdP's
    // own session cookies and then redirects to post_logout_redirect_uri).
    if (!endSessionUrl) return false;
    window.location.assign(endSessionUrl);
    return true;
  }, [queryClient, syncPrincipal]);

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      if (!user) throw new Error("Not authenticated");

      const body: ChangePasswordRequest = { current_password: currentPassword, new_password: newPassword };
      await unwrap(sdkChangePassword({ path: { id: user.id }, body }));

      setMustChangePassword(false);
      setPasswordExpiresAt(null);
      setSetupRequired(false);
      // The backend has ended every session of the user. A full page load, so
      // that nothing of the old one is left, with the notice on the login page:
      // a toast here would be gone with the page (#1487).
      window.location.assign("/login?password_changed=1");
    },
    [user]
  );

  const clearMustChangePassword = useCallback(() => {
    setMustChangePassword(false);
  }, []);

  const attemptDemoAutoLogin = useCallback(async (): Promise<void> => {
    try {
      const healthRes = await fetch("/health");
      const health = await healthRes.json();
      if (health.demo_mode !== true) return;

      // Well-known demo instance credentials (not a secret; the backend
      // generates this deterministic account when running in demo mode).
      const body: LoginRequest = {
        username: "admin",
        password: process.env.NEXT_PUBLIC_DEMO_CREDENTIAL ?? "demo", // NOSONAR
      };
      const { data, error } = await sdkLogin({ body });
      if (error) return;
      storeTokens(data as unknown as LoginResponse);
      await refreshUser();
    } catch {
      // Health check or demo auto-login failed, continue as anonymous
    }
  }, [refreshUser]);

  /**
   * Find out who is signed in from the httpOnly cookies (sent automatically
   * by the browser). `attempt` counts earlier checks that came back busy.
   *
   * The access cookie lives only as long as the access token, while the
   * refresh cookie lasts longer and is scoped to the refresh endpoint, so it
   * is never sent to `/auth/me`. A 401 here can therefore just mean the
   * access token expired: refresh once and ask again before deciding the
   * visitor is anonymous. Otherwise the shell stays signed out until a
   * reload even though the data requests on the page recover on their own
   * (#1084).
   *
   * A 503 or 429 (after the fetch layer's own retries) says nothing about
   * the session, so it is not treated as signed out: the check is scheduled
   * again and `isLoading` stays true (#1281).
   */
  const checkSession = useCallback(
    async (attempt: number): Promise<void> => {
      if (sessionCheckInFlight.current) return;
      sessionCheckInFlight.current = true;
      try {
        try {
          const first = await sdkGetCurrentUser();
          let { data, error } = first;
          let response: Response | undefined = first.response;
          let refreshed = false;
          // Not on /callback: the SSO code exchange there sets a new session,
          // and a refresh of the old one racing it could overwrite it.
          const onCallback =
            typeof window !== "undefined" &&
            window.location.pathname.startsWith("/callback");
          if (error && response?.status === 401 && !onCallback) {
            // With a remote instance active the 401 may be the remote's (#1204).
            const local = await localSessionState();
            if (local === 'valid') {
              // The local session is fine, so the remote refused its API key:
              // say so instead of just looking signed out (#1227).
              notifyRemoteKeyRejected();
            } else if (local === 'expired' && (await refreshSession())) {
              refreshed = true;
              const second = await sdkGetCurrentUser();
              ({ data, error } = second);
              response = second.response;
            }
          }
          if (error && response && isOverloadStatus(response.status)) {
            setSessionUnavailable({
              attempt,
              retryInSeconds: sessionRetryDelay(retryAfterSeconds(response), attempt),
            });
            return;
          }
          if (!error && data) {
            const userData = data as unknown as User;
            if (refreshed || attempt > 0) {
              // Refreshed: the initial system-config request and any data
              // queries went out before the refresh, so they were answered
              // as anonymous (#487, #844). After a busy check: they may have
              // failed while the server was shedding. Refetch them for this
              // principal either way.
              void syncPrincipal(userData.id, true);
            } else {
              // The session cookie went out with the initial system-config
              // request too, so the cache already matches this principal.
              principalRef.current = userData.id;
            }
            setUser(userData);
            setPasswordExpiresAt(userData.password_expires_at ?? null);
            setMustChangePassword(!!userData.must_change_password);
            setSessionUnavailable(null);
            setIsLoading(false);
            return;
          }
        } catch {
          // Not authenticated via cookie, continue
        }

        setSessionUnavailable(null);
        // Clean up any legacy localStorage tokens from older versions
        clearTokens();

        // In demo mode, auto-login as admin so visitors see the full UI
        await attemptDemoAutoLogin();
        setIsLoading(false);
      } finally {
        sessionCheckInFlight.current = false;
      }
    },
    [syncPrincipal, attemptDemoAutoLogin]
  );

  // While the server is busy, check the session again after the delay.
  useEffect(() => {
    if (!sessionUnavailable) return;
    const next = sessionUnavailable.attempt + 1;
    const timer = setTimeout(() => {
      void checkSession(next);
    }, sessionUnavailable.retryInSeconds * 1000);
    return () => clearTimeout(timer);
  }, [sessionUnavailable, checkSession]);

  const retrySessionCheck = useCallback(() => {
    if (sessionUnavailable) void checkSession(sessionUnavailable.attempt + 1);
  }, [sessionUnavailable, checkSession]);

  // Check for existing token on mount, auto-login in demo mode
  useEffect(() => {
    async function initAuth(): Promise<void> {
      // Check if first-boot setup is required
      try {
        const { data: setupData } = await sdkSetupStatus();
        // The backend ships an optional `setup_password_hint` via
        // artifact-keeper#2802, but the generated SDK type doesn't carry it
        // until the SDK regenerates from the upgraded OpenAPI spec. Read it off
        // the runtime object via a narrowed cast so the deployment-aware hint
        // plumbs through as soon as the backend rolls out. Once the SDK is
        // regenerated with the field, this extra type can collapse away.
        const status = setupData as unknown as
          | (SetupStatusResponse & { setup_password_hint?: string | null })
          | undefined;
        if (status?.setup_required) {
          setSetupRequired(true);
        }
        const hint = status?.setup_password_hint?.trim();
        setSetupPasswordHint(hint ? hint : null);
      } catch {
        // Setup endpoint not available, continue normally
      }

      await checkSession(0);
    }

    initAuth();
  }, [checkSession]);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated,
        isLoading,
        mustChangePassword,
        passwordExpiresAt,
        setupRequired,
        setupPasswordHint,
        totpRequired,
        totpToken,
        login,
        logout,
        refreshUser,
        changePassword,
        clearMustChangePassword,
        verifyTotp,
        beginTotpChallenge,
        clearTotpRequired,
        remoteKeyRejected,
        sessionUnavailable: sessionUnavailable
          ? { retryInSeconds: sessionUnavailable.retryInSeconds }
          : null,
        retrySessionCheck,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
