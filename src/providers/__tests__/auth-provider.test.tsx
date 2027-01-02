// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

// ---------------------------------------------------------------------------
// Mocks (must be before component import)
// ---------------------------------------------------------------------------

const mockDismissSessionToasts = vi.fn();
vi.mock("@/lib/session-toasts", () => ({ dismissSessionToasts: () => mockDismissSessionToasts() }));

const mockRefreshSession = vi.fn();
// Resolves to the local session state: "expired" | "valid" | "unknown".
const mockLocalSessionState = vi.fn();
vi.mock("@/lib/sdk-client", () => ({
  refreshSession: () => mockRefreshSession(),
  localSessionState: () => mockLocalSessionState(),
  REMOTE_KEY_REJECTED_EVENT: "ak:remote-key-rejected",
  notifyRemoteKeyRejected: () => window.dispatchEvent(new Event("ak:remote-key-rejected")),
}));

const mockSdkLogin = vi.fn();
const mockSdkLogout = vi.fn();
const mockSdkGetCurrentUser = vi.fn();
const mockSdkVerifyTotp = vi.fn();
const mockSdkChangePassword = vi.fn();
const mockSdkSetupStatus = vi.fn();

vi.mock("@artifact-keeper/sdk", () => ({
  login: (...args: any[]) => mockSdkLogin(...args),
  logout: (...args: any[]) => mockSdkLogout(...args),
  getCurrentUser: (...args: any[]) => mockSdkGetCurrentUser(...args),
  verifyTotp: (...args: any[]) => mockSdkVerifyTotp(...args),
  changePassword: (...args: any[]) => mockSdkChangePassword(...args),
  setupStatus: (...args: any[]) => mockSdkSetupStatus(...args),
}));

// Mock fetch for demo auto-login health check
const originalFetch = globalThis.fetch;

// Provide localStorage stub for jsdom (the auth-provider calls localStorage.removeItem)
const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => { store[key] = value; },
    removeItem: (key: string) => { delete store[key]; },
    clear: () => { store = {}; },
    get length() { return Object.keys(store).length; },
    key: (index: number) => Object.keys(store)[index] ?? null,
  };
})();
Object.defineProperty(globalThis, "localStorage", { value: localStorageMock, writable: true });

// ---------------------------------------------------------------------------
// Import under test (after mocks)
// ---------------------------------------------------------------------------

import { AuthProvider, useAuth } from "../auth-provider";

// ---------------------------------------------------------------------------
// Test consumer component
// ---------------------------------------------------------------------------

const capturedAuthRef = { current: null as ReturnType<typeof useAuth> | null };

function TestConsumer() {
  const auth = useAuth();
  // A layout effect runs in the same commit as the DOM update. A passive
  // effect can run later, so a test that waited for the DOM could still call a
  // method of the previous render, such as a retrySessionCheck that sees no
  // busy session check and does nothing.
  React.useLayoutEffect(() => {
    capturedAuthRef.current = auth;
  });
  return (
    <div>
      <span data-testid="authenticated">{String(auth.isAuthenticated)}</span>
      <span data-testid="loading">{String(auth.isLoading)}</span>
      <span data-testid="must-change">{String(auth.mustChangePassword)}</span>
      <span data-testid="expires-at">{auth.passwordExpiresAt ?? "null"}</span>
      <span data-testid="remote-key-rejected">{String(auth.remoteKeyRejected)}</span>
      <span data-testid="session-unavailable">
        {auth.sessionUnavailable ? String(auth.sessionUnavailable.retryInSeconds) : "null"}
      </span>
    </div>
  );
}

// AuthProvider calls useQueryClient (to invalidate auth-scoped queries on
// login/logout, #487), so every render must sit under a QueryClientProvider —
// as it does in production (src/providers/index.tsx).
function renderWithQuery(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("AuthProvider", () => {
  beforeEach(() => {
    mockSdkLogin.mockReset();
    mockSdkLogout.mockReset();
    mockSdkGetCurrentUser.mockReset();
    mockSdkVerifyTotp.mockReset();
    mockSdkChangePassword.mockReset();
    mockSdkSetupStatus.mockReset();
    mockRefreshSession.mockReset();
    mockRefreshSession.mockResolvedValue(false);
    mockLocalSessionState.mockReset();
    mockLocalSessionState.mockResolvedValue("expired");
    capturedAuthRef.current = null;

    // Default: setup not required, not authenticated
    mockSdkSetupStatus.mockResolvedValue({ data: { setup_required: false } });
    mockSdkGetCurrentUser.mockResolvedValue({ data: null, error: "not_authenticated" });

    // Mock fetch for health check (non-demo)
    globalThis.fetch = vi.fn().mockResolvedValue({
      json: () => Promise.resolve({ demo_mode: false }),
    }) as any;
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    globalThis.fetch = originalFetch;
  });

  it("starts in loading state and then resolves", async () => {
    renderWithQuery(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("loading").textContent).toBe("false");
    });

    expect(screen.getByTestId("authenticated").textContent).toBe("false");
  });

  // -- #1084: an expired access cookie with a still-valid refresh cookie ----

  describe("initial load with an expired access cookie (#1084)", () => {
    const USER = {
      id: "u1",
      username: "admin",
      email: "admin@test.com",
      is_admin: true,
      must_change_password: false,
    };
    const unauthorized = { data: undefined, error: { code: "UNAUTHORIZED" }, response: { status: 401 } };

    function mount(queryClient?: QueryClient) {
      const ui = (
        <AuthProvider>
          <TestConsumer />
        </AuthProvider>
      );
      if (queryClient) {
        render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
      } else {
        renderWithQuery(ui);
      }
    }

    it("refetches the queries answered as anonymous before the refresh", async () => {
      mockSdkGetCurrentUser
        .mockResolvedValueOnce(unauthorized)
        .mockResolvedValueOnce({ data: USER, error: undefined });
      mockRefreshSession.mockResolvedValue(true);
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const invalidate = vi.spyOn(queryClient, "invalidateQueries");

      mount(queryClient);
      await waitFor(() => expect(screen.getByTestId("authenticated").textContent).toBe("true"));

      expect(invalidate).toHaveBeenCalled();
    });

    it("keeps the cache when /auth/me succeeds without a refresh", async () => {
      mockSdkGetCurrentUser.mockResolvedValue({ data: USER, error: undefined });
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const invalidate = vi.spyOn(queryClient, "invalidateQueries");

      mount(queryClient);
      await waitFor(() => expect(screen.getByTestId("authenticated").textContent).toBe("true"));

      expect(mockRefreshSession).not.toHaveBeenCalled();
      expect(invalidate).not.toHaveBeenCalled();
    });

    it("does not refresh on /callback, where the SSO exchange sets the session", async () => {
      window.history.pushState({}, "", "/callback?code=abc");
      try {
        mockSdkGetCurrentUser.mockResolvedValue(unauthorized);
        mockRefreshSession.mockResolvedValue(true);

        mount();
        await waitFor(() => expect(screen.getByTestId("loading").textContent).toBe("false"));

        expect(mockRefreshSession).not.toHaveBeenCalled();
      } finally {
        window.history.pushState({}, "", "/");
      }
    });

    it("refreshes the session and asks again, so the shell renders signed in", async () => {
      mockSdkGetCurrentUser
        .mockResolvedValueOnce(unauthorized)
        .mockResolvedValueOnce({ data: USER, error: undefined });
      mockRefreshSession.mockResolvedValue(true);

      mount();
      await waitFor(() => expect(screen.getByTestId("loading").textContent).toBe("false"));

      expect(mockRefreshSession).toHaveBeenCalledTimes(1);
      expect(mockSdkGetCurrentUser).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId("authenticated").textContent).toBe("true");
    });

    it("stays anonymous, without asking again, when the refresh fails", async () => {
      mockSdkGetCurrentUser.mockResolvedValue(unauthorized);
      mockRefreshSession.mockResolvedValue(false);

      mount();
      await waitFor(() => expect(screen.getByTestId("loading").textContent).toBe("false"));

      expect(mockRefreshSession).toHaveBeenCalledTimes(1);
      expect(mockSdkGetCurrentUser).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("authenticated").textContent).toBe("false");
    });

    it("stays anonymous when the second ask is refused too, and does not loop", async () => {
      mockSdkGetCurrentUser.mockResolvedValue(unauthorized);
      mockRefreshSession.mockResolvedValue(true);

      mount();
      await waitFor(() => expect(screen.getByTestId("loading").textContent).toBe("false"));

      expect(mockRefreshSession).toHaveBeenCalledTimes(1);
      expect(mockSdkGetCurrentUser).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId("authenticated").textContent).toBe("false");
    });

    it("does not refresh the local session when the 401 came from a remote instance (#1204)", async () => {
      mockSdkGetCurrentUser.mockResolvedValue(unauthorized);
      mockRefreshSession.mockResolvedValue(true);
      mockLocalSessionState.mockResolvedValue("valid");

      mount();
      await waitFor(() => expect(screen.getByTestId("loading").textContent).toBe("false"));

      expect(mockLocalSessionState).toHaveBeenCalledTimes(1);
      expect(mockRefreshSession).not.toHaveBeenCalled();
      expect(mockSdkGetCurrentUser).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("authenticated").textContent).toBe("false");
    });

    it("reports a rejected remote key when the local session is valid (#1227)", async () => {
      mockSdkGetCurrentUser.mockResolvedValue(unauthorized);
      mockLocalSessionState.mockResolvedValue("valid");

      mount();
      await waitFor(() =>
        expect(screen.getByTestId("remote-key-rejected").textContent).toBe("true")
      );
      expect(mockRefreshSession).not.toHaveBeenCalled();
    });

    it("neither refreshes nor blames the remote key when the local check is inconclusive (#1227)", async () => {
      mockSdkGetCurrentUser.mockResolvedValue(unauthorized);
      mockLocalSessionState.mockResolvedValue("unknown");

      mount();
      await waitFor(() => expect(screen.getByTestId("loading").textContent).toBe("false"));
      expect(mockRefreshSession).not.toHaveBeenCalled();
      expect(screen.getByTestId("remote-key-rejected").textContent).toBe("false");
    });

    it("reports a rejected remote key when another request signals it (#1227)", async () => {
      mockSdkGetCurrentUser.mockResolvedValue({ data: USER, error: undefined });

      mount();
      await waitFor(() => expect(screen.getByTestId("authenticated").textContent).toBe("true"));
      expect(screen.getByTestId("remote-key-rejected").textContent).toBe("false");
      act(() => {
        window.dispatchEvent(new Event("ak:remote-key-rejected"));
      });
      expect(screen.getByTestId("remote-key-rejected").textContent).toBe("true");
    });

    it("still refreshes when the local session behind a remote instance expired (#1204)", async () => {
      mockSdkGetCurrentUser
        .mockResolvedValueOnce(unauthorized)
        .mockResolvedValueOnce({ data: USER, error: undefined });
      mockRefreshSession.mockResolvedValue(true);
      mockLocalSessionState.mockResolvedValue("expired");

      mount();
      await waitFor(() => expect(screen.getByTestId("authenticated").textContent).toBe("true"));

      expect(mockLocalSessionState).toHaveBeenCalledTimes(1);
      expect(mockRefreshSession).toHaveBeenCalledTimes(1);
    });

    it("does not try to refresh on an error that is not a 401", async () => {
      mockSdkGetCurrentUser.mockResolvedValue({
        data: undefined,
        error: { code: "INTERNAL" },
        response: { status: 500 },
      });

      mount();
      await waitFor(() => expect(screen.getByTestId("loading").textContent).toBe("false"));

      expect(mockRefreshSession).not.toHaveBeenCalled();
      expect(mockLocalSessionState).not.toHaveBeenCalled();
      expect(screen.getByTestId("authenticated").textContent).toBe("false");
    });

    it("does not refresh when the first ask already succeeded", async () => {
      mockSdkGetCurrentUser.mockResolvedValue({ data: USER, error: undefined });

      mount();
      await waitFor(() => expect(screen.getByTestId("loading").textContent).toBe("false"));

      expect(mockRefreshSession).not.toHaveBeenCalled();
      expect(screen.getByTestId("authenticated").textContent).toBe("true");
    });
  });

  it("sets passwordExpiresAt from user data on init when authenticated", async () => {
    const expiresAt = "2026-05-01T00:00:00Z";
    mockSdkGetCurrentUser.mockResolvedValue({
      data: {
        id: "u1",
        username: "admin",
        email: "admin@test.com",
        is_admin: true,
        password_expires_at: expiresAt,
        must_change_password: false,
      },
      error: null,
    });

    renderWithQuery(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("loading").textContent).toBe("false");
    });

    expect(screen.getByTestId("authenticated").textContent).toBe("true");
    expect(screen.getByTestId("expires-at").textContent).toBe(expiresAt);
  });

  it("sets passwordExpiresAt to null when user has no expiry", async () => {
    mockSdkGetCurrentUser.mockResolvedValue({
      data: {
        id: "u1",
        username: "admin",
        email: "admin@test.com",
        is_admin: true,
        must_change_password: false,
      },
      error: null,
    });

    renderWithQuery(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("loading").textContent).toBe("false");
    });

    expect(screen.getByTestId("expires-at").textContent).toBe("null");
  });

  it("sets mustChangePassword from user data on init", async () => {
    mockSdkGetCurrentUser.mockResolvedValue({
      data: {
        id: "u1",
        username: "admin",
        email: "admin@test.com",
        is_admin: true,
        must_change_password: true,
        password_expires_at: null,
      },
      error: null,
    });

    renderWithQuery(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("loading").textContent).toBe("false");
    });

    expect(screen.getByTestId("must-change").textContent).toBe("true");
  });

  it("clears passwordExpiresAt on refreshUser error", async () => {
    // Start authenticated
    const expiresAt = "2026-05-01T00:00:00Z";
    mockSdkGetCurrentUser.mockResolvedValueOnce({
      data: {
        id: "u1",
        username: "admin",
        email: "admin@test.com",
        is_admin: true,
        password_expires_at: expiresAt,
        must_change_password: false,
      },
      error: null,
    });

    renderWithQuery(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("expires-at").textContent).toBe(expiresAt);
    });

    // Now refreshUser fails
    mockSdkGetCurrentUser.mockResolvedValueOnce({
      data: null,
      error: "session_expired",
    });

    await act(async () => {
      await capturedAuthRef.current!.refreshUser();
    });

    expect(screen.getByTestId("expires-at").textContent).toBe("null");
    expect(screen.getByTestId("authenticated").textContent).toBe("false");
  });

  it("clears passwordExpiresAt on logout", async () => {
    const expiresAt = "2026-06-15T00:00:00Z";
    mockSdkGetCurrentUser.mockResolvedValue({
      data: {
        id: "u1",
        username: "admin",
        email: "admin@test.com",
        is_admin: true,
        password_expires_at: expiresAt,
        must_change_password: false,
      },
      error: null,
    });
    mockSdkLogout.mockResolvedValue({});

    renderWithQuery(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("expires-at").textContent).toBe(expiresAt);
    });

    await act(async () => {
      await capturedAuthRef.current!.logout();
    });

    expect(screen.getByTestId("expires-at").textContent).toBe("null");
    expect(screen.getByTestId("authenticated").textContent).toBe("false");
  });

  it("dismisses session-bound toasts on sign-out (#1228)", async () => {
    mockSdkGetCurrentUser.mockResolvedValue({
      data: { id: "u1", username: "admin", email: "admin@test.com", is_admin: true },
      error: null,
    });
    mockSdkLogout.mockResolvedValue({});
    renderWithQuery(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>
    );
    await waitFor(() => expect(screen.getByTestId("authenticated").textContent).toBe("true"));
    mockDismissSessionToasts.mockClear();
    await act(async () => {
      await capturedAuthRef.current!.logout();
    });
    expect(mockDismissSessionToasts).toHaveBeenCalled();
  });

  it("clears passwordExpiresAt after changing password", async () => {
    const expiresAt = "2026-04-20T00:00:00Z";
    mockSdkGetCurrentUser.mockResolvedValue({
      data: {
        id: "u1",
        username: "admin",
        email: "admin@test.com",
        is_admin: true,
        password_expires_at: expiresAt,
        must_change_password: true,
      },
      error: null,
    });
    mockSdkChangePassword.mockResolvedValue({ error: null });

    renderWithQuery(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("authenticated").textContent).toBe("true");
      expect(screen.getByTestId("expires-at").textContent).toBe(expiresAt);
      expect(screen.getByTestId("must-change").textContent).toBe("true");
    });

    await act(async () => {
      await capturedAuthRef.current!.changePassword("oldpass", "newpass");
    });

    expect(screen.getByTestId("expires-at").textContent).toBe("null");
    expect(screen.getByTestId("must-change").textContent).toBe("false");
  });

  it("sets passwordExpiresAt after login via refreshUser", async () => {
    const expiresAt = "2026-07-01T00:00:00Z";

    // First call during init: not authenticated
    mockSdkGetCurrentUser.mockResolvedValueOnce({
      data: null,
      error: "not_authenticated",
    });

    mockSdkLogin.mockResolvedValueOnce({
      data: {
        access_token: "tok",
        refresh_token: "rtok",
        expires_in: 3600,
        token_type: "bearer",
        must_change_password: false,
      },
      error: null,
    });

    // After login, refreshUser is called
    mockSdkGetCurrentUser.mockResolvedValueOnce({
      data: {
        id: "u1",
        username: "admin",
        email: "admin@test.com",
        is_admin: true,
        password_expires_at: expiresAt,
        must_change_password: false,
      },
      error: null,
    });

    renderWithQuery(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("loading").textContent).toBe("false");
    });

    await act(async () => {
      await capturedAuthRef.current!.login("admin", "password");
    });

    expect(screen.getByTestId("expires-at").textContent).toBe(expiresAt);
    expect(screen.getByTestId("authenticated").textContent).toBe("true");
  });

  it("beginTotpChallenge puts up the TOTP step and verifyTotp redeems that token (artifact-keeper#5484)", async () => {
    renderWithQuery(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId("loading").textContent).toBe("false");
    });

    // The LDAP login page and the SSO callback hand over the challenge token
    // they got instead of a session.
    act(() => {
      capturedAuthRef.current!.beginTotpChallenge("sso-pending.jwt");
    });
    expect(capturedAuthRef.current!.totpRequired).toBe(true);
    expect(capturedAuthRef.current!.totpToken).toBe("sso-pending.jwt");
    expect(screen.getByTestId("authenticated").textContent).toBe("false");

    mockSdkVerifyTotp.mockResolvedValueOnce({
      data: { access_token: "tok", refresh_token: "rtok", must_change_password: false },
      error: null,
    });
    mockSdkGetCurrentUser.mockResolvedValueOnce({
      data: { id: "u2", username: "fed", email: "fed@test.com", is_admin: false },
      error: null,
    });
    await act(async () => {
      await capturedAuthRef.current!.verifyTotp("654321");
    });

    expect(mockSdkVerifyTotp).toHaveBeenCalledWith({
      body: { totp_token: "sso-pending.jwt", code: "654321" },
    });
    expect(capturedAuthRef.current!.totpRequired).toBe(false);
    expect(capturedAuthRef.current!.totpToken).toBeNull();
    expect(screen.getByTestId("authenticated").textContent).toBe("true");
  });

  describe("a busy server on the session check (#1281)", () => {
    const USER = {
      id: "u1",
      username: "admin",
      email: "admin@test.com",
      is_admin: true,
      must_change_password: false,
    };
    const shed = (retryAfter: string) => ({
      data: undefined,
      error: { code: "POOL_EXHAUSTED", message: "busy", status: 503 },
      response: new Response("", { status: 503, headers: { "Retry-After": retryAfter } }),
    });

    it("does not treat a 503 on the first /auth/me as signed out, and recovers on retry", async () => {
      mockSdkGetCurrentUser
        .mockResolvedValueOnce(shed("20"))
        .mockResolvedValueOnce({ data: USER, error: undefined, response: new Response("{}") });

      renderWithQuery(
        <AuthProvider>
          <TestConsumer />
        </AuthProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("session-unavailable").textContent).toBe("20");
      });
      // Still loading, so guarded pages wait instead of redirecting to /login.
      expect(screen.getByTestId("loading").textContent).toBe("true");
      expect(screen.getByTestId("authenticated").textContent).toBe("false");
      // The anonymous path (demo auto-login probe) did not run.
      expect(globalThis.fetch).not.toHaveBeenCalled();
      expect(mockRefreshSession).not.toHaveBeenCalled();

      await act(async () => {
        capturedAuthRef.current!.retrySessionCheck();
      });

      await waitFor(() => {
        expect(screen.getByTestId("authenticated").textContent).toBe("true");
      });
      expect(screen.getByTestId("loading").textContent).toBe("false");
      expect(screen.getByTestId("session-unavailable").textContent).toBe("null");
    });

    it("checks again by itself after Retry-After", async () => {
      mockSdkGetCurrentUser
        .mockResolvedValueOnce(shed("1"))
        .mockResolvedValueOnce({ data: USER, error: undefined, response: new Response("{}") });

      renderWithQuery(
        <AuthProvider>
          <TestConsumer />
        </AuthProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("session-unavailable").textContent).toBe("1");
      });
      await waitFor(
        () => {
          expect(screen.getByTestId("authenticated").textContent).toBe("true");
        },
        { timeout: 3000 }
      );
      expect(mockSdkGetCurrentUser).toHaveBeenCalledTimes(2);
    });

    it("goes anonymous once the retried check says 401", async () => {
      mockSdkGetCurrentUser
        .mockResolvedValueOnce(shed("20"))
        .mockResolvedValueOnce({
          data: undefined,
          error: { code: "UNAUTHORIZED" },
          response: new Response("", { status: 401 }),
        });

      renderWithQuery(
        <AuthProvider>
          <TestConsumer />
        </AuthProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("session-unavailable").textContent).toBe("20");
      });
      await act(async () => {
        capturedAuthRef.current!.retrySessionCheck();
      });
      await waitFor(() => {
        expect(screen.getByTestId("loading").textContent).toBe("false");
      });
      expect(screen.getByTestId("authenticated").textContent).toBe("false");
      expect(screen.getByTestId("session-unavailable").textContent).toBe("null");
    });

    it("keeps a signed-in user when refreshUser is shed", async () => {
      mockSdkGetCurrentUser.mockResolvedValueOnce({ data: USER, error: undefined });

      renderWithQuery(
        <AuthProvider>
          <TestConsumer />
        </AuthProvider>
      );
      await waitFor(() => {
        expect(screen.getByTestId("authenticated").textContent).toBe("true");
      });

      mockSdkGetCurrentUser.mockResolvedValueOnce(shed("5"));
      await act(async () => {
        await capturedAuthRef.current!.refreshUser();
      });

      expect(screen.getByTestId("authenticated").textContent).toBe("true");
      expect(screen.getByTestId("session-unavailable").textContent).toBe("null");
    });
  });

  it("throws error when useAuth is used outside AuthProvider", () => {
    function BareConsumer() {
      useAuth();
      return null;
    }

    expect(() => render(<BareConsumer />)).toThrow(
      "useAuth must be used within an AuthProvider"
    );
  });

  // -------------------------------------------------------------------------
  // #1272: RP-initiated OIDC logout
  // -------------------------------------------------------------------------
  describe("sign-out and the identity provider session (#1272)", () => {
    const END_SESSION =
      "https://idp.example.com/logout?client_id=ak&id_token_hint=eyJ";
    const originalLocation = window.location;
    const mockAssign = vi.fn();

    beforeEach(() => {
      mockAssign.mockReset();
      Object.defineProperty(window, "location", {
        configurable: true,
        value: { ...originalLocation, assign: mockAssign },
      });
      sessionStorage.clear();
      mockSdkGetCurrentUser.mockResolvedValue({
        data: { id: "u1", username: "oidc-user", email: "u@test.com", is_admin: false },
        error: null,
      });
    });

    afterEach(() => {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      });
    });

    it("goes to the login page with a notice after a password change (#1487)", async () => {
      renderWithQuery(
        <AuthProvider>
          <TestConsumer />
        </AuthProvider>
      );
      await waitFor(() => expect(screen.getByTestId("authenticated").textContent).toBe("true"));

      mockSdkChangePassword.mockResolvedValueOnce({ error: { message: "Too short" } });
      await act(async () => {
        await capturedAuthRef.current!.changePassword("old", "new").catch(() => {});
      });
      expect(mockAssign).not.toHaveBeenCalled();

      mockSdkChangePassword.mockResolvedValueOnce({ error: null });
      await act(async () => {
        await capturedAuthRef.current!.changePassword("old", "new");
      });
      expect(mockAssign).toHaveBeenCalledWith("/login?password_changed=1");
    });

    async function signOut(): Promise<boolean> {
      renderWithQuery(
        <AuthProvider>
          <TestConsumer />
        </AuthProvider>
      );
      await waitFor(() => expect(screen.getByTestId("authenticated").textContent).toBe("true"));
      // Signing in clears the silent-SSO guard.
      expect(sessionStorage.getItem("ak.silent-sso.attempted")).toBeNull();
      let leaving = false;
      await act(async () => {
        leaving = await capturedAuthRef.current!.logout();
      });
      // Local sign-out happens in every case.
      expect(screen.getByTestId("authenticated").textContent).toBe("false");
      // ...and the silent-SSO guard is set so the IdP cannot sign the user
      // straight back in during this browser session.
      expect(sessionStorage.getItem("ak.silent-sso.attempted")).toBe("1");
      return leaving;
    }

    it("sends the browser to end_session_url after clearing local state", async () => {
      mockSdkLogout.mockResolvedValue({ data: { end_session_url: END_SESSION }, error: undefined });
      mockAssign.mockImplementation(() => {
        // Local state is already gone when the browser leaves.
        expect(sessionStorage.getItem("ak.silent-sso.attempted")).toBe("1");
      });
      expect(await signOut()).toBe(true);
      expect(mockAssign).toHaveBeenCalledTimes(1);
      expect(mockAssign).toHaveBeenCalledWith(END_SESSION);
    });

    it("stays in the app when the response has no end_session_url (backend 1.13 local logout)", async () => {
      mockSdkLogout.mockResolvedValue({ data: {}, error: undefined });
      expect(await signOut()).toBe(false);
      expect(mockAssign).not.toHaveBeenCalled();
    });

    it("stays in the app on a backend 1.12.x empty logout body", async () => {
      mockSdkLogout.mockResolvedValue({ data: undefined, error: undefined });
      expect(await signOut()).toBe(false);
      expect(mockAssign).not.toHaveBeenCalled();
    });

    it("ignores an end_session_url that is not https", async () => {
      mockSdkLogout.mockResolvedValue({
        data: { end_session_url: "javascript:alert(document.cookie)" },
        error: undefined,
      });
      expect(await signOut()).toBe(false);
      expect(mockAssign).not.toHaveBeenCalled();
    });

    it("signs out locally when the logout request fails with an error result", async () => {
      mockSdkLogout.mockResolvedValue({
        data: { end_session_url: END_SESSION },
        error: { error: "internal" },
      });
      expect(await signOut()).toBe(false);
      expect(mockAssign).not.toHaveBeenCalled();
    });

    it("signs out locally when the logout request throws", async () => {
      mockSdkLogout.mockRejectedValue(new TypeError("Failed to fetch"));
      expect(await signOut()).toBe(false);
      expect(mockAssign).not.toHaveBeenCalled();
    });
  });
});
