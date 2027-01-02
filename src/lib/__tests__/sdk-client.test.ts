import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ---------------------------------------------------------------------------
// Mock the SDK client and capture interceptors
// ---------------------------------------------------------------------------

const mockSetConfig = vi.fn();
const requestInterceptors: Array<(req: Request) => Request> = [];
const responseInterceptors: Array<
  (res: Response, req: Request) => Response | Promise<Response>
> = [];
const errorInterceptors: Array<(err: unknown, res: Response | undefined) => unknown> = [];

vi.mock("@artifact-keeper/sdk/client", () => ({
  client: {
    setConfig: (...args: any[]) => mockSetConfig(...args),
    interceptors: {
      request: {
        use: vi.fn((fn: (req: Request) => Request) => {
          requestInterceptors.push(fn);
        }),
      },
      response: {
        use: vi.fn(
          (
            fn: (res: Response, req: Request) => Response | Promise<Response>
          ) => {
            responseInterceptors.push(fn);
          }
        ),
      },
      error: {
        use: vi.fn((fn: (err: unknown, res: Response | undefined) => unknown) => {
          errorInterceptors.push(fn);
        }),
      },
    },
  },
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const mockStorage: Record<string, string> = {};

function setupBrowserEnv(overrides: Partial<{ pathname: string; href: string }> = {}) {
  for (const key of Object.keys(mockStorage)) delete mockStorage[key];

  vi.stubGlobal("window", {
    location: {
      origin: "http://localhost:3000",
      pathname: overrides.pathname ?? "/",
      href: overrides.href ?? "/",
    },
  });

  vi.stubGlobal("localStorage", {
    getItem: vi.fn((key: string) => mockStorage[key] ?? null),
    setItem: vi.fn((key: string, val: string) => {
      mockStorage[key] = val;
    }),
    removeItem: vi.fn((key: string) => {
      delete mockStorage[key];
    }),
  });
}

function setupServerEnv() {
  // Simulate server-side: no window
  vi.stubGlobal("window", undefined);
}

function setupDocument(visibilityState: "visible" | "hidden" = "visible") {
  const listeners: Array<() => void> = [];
  vi.stubGlobal("document", {
    visibilityState,
    addEventListener: (event: string, cb: () => void) => {
      if (event === "visibilitychange") listeners.push(cb);
    },
  });
  return {
    fireVisibilityChange() {
      for (const cb of listeners) cb();
    },
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("sdk-client", () => {
  beforeEach(() => {
    vi.resetModules();
    requestInterceptors.length = 0;
    responseInterceptors.length = 0;
    mockSetConfig.mockClear();
    for (const key of Object.keys(mockStorage)) delete mockStorage[key];
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  // -------------------------------------------------------------------------
  // getActiveInstanceBaseUrl
  // -------------------------------------------------------------------------

  describe("getActiveInstanceBaseUrl", () => {
    it("returns empty string on server-side (window undefined)", async () => {
      setupServerEnv();
      const { getActiveInstanceBaseUrl } = await import("../sdk-client");
      expect(getActiveInstanceBaseUrl()).toBe("");
    });

    it("returns empty string for local instance", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";
      const { getActiveInstanceBaseUrl } = await import("../sdk-client");
      expect(getActiveInstanceBaseUrl()).toBe("");
    });

    it("returns proxy path for remote instance", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "remote-1";
      const { getActiveInstanceBaseUrl } = await import("../sdk-client");
      expect(getActiveInstanceBaseUrl()).toBe(
        "/api/v1/instances/remote-1/proxy"
      );
    });

    it("returns empty string when no active instance is set (defaults to local)", async () => {
      setupBrowserEnv();
      const { getActiveInstanceBaseUrl } = await import("../sdk-client");
      expect(getActiveInstanceBaseUrl()).toBe("");
    });

    it("encodes special characters in instance ID", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "inst/special&id";
      const { getActiveInstanceBaseUrl } = await import("../sdk-client");
      const result = getActiveInstanceBaseUrl();
      expect(result).toContain(encodeURIComponent("inst/special&id"));
      expect(result).not.toContain("inst/special&id");
    });

    it("returns API_BASE_URL when localStorage throws", async () => {
      setupBrowserEnv();
      // Override localStorage.getItem to throw
      vi.stubGlobal("localStorage", {
        getItem: vi.fn(() => {
          throw new Error("SecurityError");
        }),
        setItem: vi.fn(),
        removeItem: vi.fn(),
      });
      const { getActiveInstanceBaseUrl } = await import("../sdk-client");
      // Should fall back to API_BASE_URL (empty string since NEXT_PUBLIC_API_URL is not set)
      expect(getActiveInstanceBaseUrl()).toBe("");
    });
  });

  // -------------------------------------------------------------------------
  // isRemoteInstance (tested indirectly through interceptors)
  // -------------------------------------------------------------------------

  describe("isRemoteInstance (indirect via interceptors)", () => {
    it("returns false on server-side", async () => {
      setupServerEnv();
      await import("../sdk-client");
      // The request interceptor checks isRemoteInstance; on server-side it returns early
      const interceptor = requestInterceptors[0];
      const request = new Request("http://localhost:3000/api/v1/repos");
      // Since window is undefined, isRemoteInstance should be false and interceptor returns unchanged request
      // But the interceptor also checks typeof window === 'undefined' first, so it returns request immediately
      // We need to create a real Request in the test environment
      const result = interceptor(request);
      expect(result.url).toBe("http://localhost:3000/api/v1/repos");
    });

    it("returns false for local instance (request unmodified)", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";
      await import("../sdk-client");
      const interceptor = requestInterceptors[0];
      const request = new Request("http://localhost:3000/api/v1/repos");
      const result = interceptor(request);
      expect(result.url).toBe("http://localhost:3000/api/v1/repos");
    });

    it("returns false when localStorage throws (request unmodified)", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "remote-1";
      await import("../sdk-client");
      const interceptor = requestInterceptors[0];

      // Now override localStorage to throw to hit the isRemoteInstance catch branch
      vi.stubGlobal("localStorage", {
        getItem: vi.fn(() => {
          throw new Error("SecurityError");
        }),
        setItem: vi.fn(),
        removeItem: vi.fn(),
      });

      const request = new Request("http://localhost:3000/api/v1/repos");
      const result = interceptor(request);
      // isRemoteInstance catches and returns false, so request is unmodified
      expect(result.url).toBe("http://localhost:3000/api/v1/repos");
    });

    it("returns true for remote instance (request modified)", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "remote-1";
      await import("../sdk-client");
      const interceptor = requestInterceptors[0];
      const request = new Request("http://localhost:3000/api/v1/repos");
      const result = interceptor(request);
      expect(new URL(result.url).pathname).toBe(
        "/api/v1/instances/remote-1/proxy/api/v1/repos"
      );
    });
  });

  // -------------------------------------------------------------------------
  // client.setConfig
  // -------------------------------------------------------------------------

  describe("client.setConfig", () => {
    it("is called with baseUrl and credentials on module import", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";
      await import("../sdk-client");
      expect(mockSetConfig).toHaveBeenCalledWith({
        baseUrl: "",
        credentials: "include",
      });
    });

    it("keeps the plain baseUrl for a remote instance; only the interceptor adds the proxy prefix (#829)", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "remote-1";
      await import("../sdk-client");
      expect(mockSetConfig).toHaveBeenCalledWith({
        baseUrl: "",
        credentials: "include",
      });
    });

    it("sends an SDK request through the proxy exactly once (#829)", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "remote-1";
      await import("../sdk-client");
      // The generated client builds `${baseUrl}${url}` and then runs the
      // request interceptors; reproduce that composition.
      const { baseUrl } = mockSetConfig.mock.calls[0][0];
      for (const path of ["/api/v1/repositories", "/api/v1/auth/me", "/api/v1/setup/status"]) {
        const built = new Request(new URL(`${baseUrl}${path}`, "http://localhost:3000"));
        const result = requestInterceptors[0](built);
        expect(new URL(result.url).pathname).toBe(
          `/api/v1/instances/remote-1/proxy${path}`
        );
      }
    });
  });

  // -------------------------------------------------------------------------
  // Local-only paths with a remote instance active (#829)
  // -------------------------------------------------------------------------

  describe("local-only paths with a remote instance active (#829)", () => {
    const local = [
      "/api/v1/auth/login",
      "/api/v1/auth/logout",
      "/api/v1/auth/refresh",
      "/api/v1/auth/totp/verify",
      "/api/v1/auth/sso/providers",
      "/api/v1/auth/sso/oidc/abc/login",
      "/api/v1/instances",
      "/api/v1/instances/remote-1",
      "/api/v1/instances/remote-1/proxy/api/v1/repositories",
    ];
    const proxied = [
      "/api/v1/auth/me",
      "/api/v1/auth/tokens",
      "/api/v1/auth/totp/setup",
      "/api/v1/repositories",
      "/api/v1/instancesfoo",
    ];

    it.each(local)("does not proxy %s", async (path) => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "remote-1";
      await import("../sdk-client");
      const result = requestInterceptors[0](new Request(`http://localhost:3000${path}`));
      expect(new URL(result.url).pathname).toBe(path);
    });

    it.each(proxied)("proxies %s", async (path) => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "remote-1";
      await import("../sdk-client");
      const result = requestInterceptors[0](new Request(`http://localhost:3000${path}`));
      expect(new URL(result.url).pathname).toBe(`/api/v1/instances/remote-1/proxy${path}`);
    });
  });

  // -------------------------------------------------------------------------
  // Request interceptor
  // -------------------------------------------------------------------------

  describe("request interceptor", () => {
    it("returns unmodified request for local instance", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";
      await import("../sdk-client");
      const interceptor = requestInterceptors[0];
      const request = new Request("http://localhost:3000/api/v1/repos");
      const result = interceptor(request);
      expect(result.url).toBe("http://localhost:3000/api/v1/repos");
    });

    it("rewrites URL for remote instance", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "remote-1";
      await import("../sdk-client");
      const interceptor = requestInterceptors[0];
      const request = new Request("http://localhost:3000/api/v1/repos");
      const result = interceptor(request);
      expect(new URL(result.url).pathname).toBe(
        "/api/v1/instances/remote-1/proxy/api/v1/repos"
      );
    });

    it("only modifies pathname, preserving protocol and host", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "remote-1";
      await import("../sdk-client");
      const interceptor = requestInterceptors[0];
      const request = new Request("http://localhost:3000/api/v1/repos");
      const result = interceptor(request);
      const url = new URL(result.url);
      expect(url.protocol).toBe("http:");
      expect(url.host).toBe("localhost:3000");
    });

    it("returns request unmodified when window is undefined (server-side)", async () => {
      setupServerEnv();
      await import("../sdk-client");
      // Re-setup browser env for the interceptor call
      setupBrowserEnv();
      const interceptor = requestInterceptors[0];
      const request = new Request("http://localhost:3000/api/v1/repos");
      // The interceptor was created during import when window was undefined,
      // but it checks typeof window at call time. Now window is defined
      // but since isRemoteInstance checks localStorage which has no active instance,
      // it defaults to local and returns unchanged.
      const result = interceptor(request);
      expect(result.url).toBe("http://localhost:3000/api/v1/repos");
    });
  });

  // -------------------------------------------------------------------------
  // CSRF defense-in-depth header
  // -------------------------------------------------------------------------

  describe("CSRF header (X-Requested-With)", () => {
    it("is added to GET requests by the request interceptor", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";
      const { CSRF_HEADER_NAME, CSRF_HEADER_VALUE } = await import(
        "../sdk-client"
      );
      const interceptor = requestInterceptors[0];
      const request = new Request("http://localhost:3000/api/v1/repos");
      const result = interceptor(request);
      expect(result.headers.get(CSRF_HEADER_NAME)).toBe(CSRF_HEADER_VALUE);
    });

    it("is added to mutating requests by the request interceptor", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";
      const { CSRF_HEADER_NAME, CSRF_HEADER_VALUE } = await import(
        "../sdk-client"
      );
      const interceptor = requestInterceptors[0];
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        const request = new Request("http://localhost:3000/api/v1/repos", {
          method,
        });
        const result = interceptor(request);
        expect(result.headers.get(CSRF_HEADER_NAME)).toBe(CSRF_HEADER_VALUE);
      }
    });

    it("exports the header name and value constants", async () => {
      setupBrowserEnv();
      const mod = await import("../sdk-client");
      expect(mod.CSRF_HEADER_NAME).toBe("X-Requested-With");
      expect(mod.CSRF_HEADER_VALUE).toBe("XMLHttpRequest");
    });

    it("preserves existing headers when adding the CSRF header", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";
      await import("../sdk-client");
      const interceptor = requestInterceptors[0];
      const request = new Request("http://localhost:3000/api/v1/repos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const result = interceptor(request);
      expect(result.headers.get("Content-Type")).toBe("application/json");
      expect(result.headers.get("X-Requested-With")).toBe("XMLHttpRequest");
    });

    it("survives the remote-instance pathname rewrite", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "remote-1";
      await import("../sdk-client");
      const interceptor = requestInterceptors[0];
      const request = new Request("http://localhost:3000/api/v1/repos", {
        method: "DELETE",
      });
      const result = interceptor(request);
      expect(new URL(result.url).pathname).toBe(
        "/api/v1/instances/remote-1/proxy/api/v1/repos"
      );
      expect(result.headers.get("X-Requested-With")).toBe("XMLHttpRequest");
    });

    it("is sent on the token refresh request", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";

      const mockFetch = vi.fn();
      mockFetch.mockResolvedValueOnce(new Response("{}", { status: 200 }));
      mockFetch.mockResolvedValueOnce(new Response("{}", { status: 200 }));
      vi.stubGlobal("fetch", mockFetch);

      await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      const response = new Response("Unauthorized", { status: 401 });
      const request = new Request("http://localhost:3000/api/v1/repos");

      await interceptor(response, request);

      expect(mockFetch).toHaveBeenCalledWith(
        "/api/v1/auth/refresh",
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({
            "X-Requested-With": "XMLHttpRequest",
          }),
        })
      );
    });

    it("is preserved on the retried request after a 401 refresh", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";

      const mockFetch = vi.fn();
      mockFetch.mockResolvedValueOnce(new Response("{}", { status: 200 }));
      mockFetch.mockResolvedValueOnce(new Response("{}", { status: 200 }));
      vi.stubGlobal("fetch", mockFetch);

      await import("../sdk-client");
      const requestInterceptor = requestInterceptors[0];
      const responseInterceptor = responseInterceptors[0];

      // Mirror the real flow: the request passed to the response interceptor
      // has already been through the request interceptor.
      const original = requestInterceptor(
        new Request("http://localhost:3000/api/v1/repos", { method: "DELETE" })
      );
      const response = new Response("Unauthorized", { status: 401 });

      await responseInterceptor(response, original);

      // Second fetch call is the retry of the original request
      const retriedRequest = mockFetch.mock.calls[1][0] as Request;
      expect(retriedRequest.headers.get("X-Requested-With")).toBe(
        "XMLHttpRequest"
      );
      expect(retriedRequest.method).toBe("DELETE");
    });

    it("is preserved on queued retries that waited for an in-flight refresh", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";

      let resolveRefresh!: (value: Response) => void;
      const refreshPromise = new Promise<Response>((resolve) => {
        resolveRefresh = resolve;
      });

      const mockFetch = vi.fn();
      mockFetch.mockImplementationOnce(() => refreshPromise);
      mockFetch.mockResolvedValueOnce(
        new Response('{"ok":true}', { status: 200 })
      );
      mockFetch.mockResolvedValueOnce(
        new Response('{"ok":true}', { status: 200 })
      );
      vi.stubGlobal("fetch", mockFetch);

      await import("../sdk-client");
      const requestInterceptor = requestInterceptors[0];
      const responseInterceptor = responseInterceptors[0];

      const request1 = requestInterceptor(
        new Request("http://localhost:3000/api/v1/repos", { method: "POST" })
      );
      const request2 = requestInterceptor(
        new Request("http://localhost:3000/api/v1/artifacts", {
          method: "DELETE",
        })
      );

      const result1Promise = responseInterceptor(
        new Response("Unauthorized", { status: 401 }),
        request1
      );
      const result2Promise = responseInterceptor(
        new Response("Unauthorized", { status: 401 }),
        request2
      );

      resolveRefresh(new Response("{}", { status: 200 }));
      await Promise.all([result1Promise, result2Promise]);

      // Calls: refresh, retry of request1, queued retry of request2
      expect(mockFetch).toHaveBeenCalledTimes(3);
      const retry1 = mockFetch.mock.calls[1][0] as Request;
      const retry2 = mockFetch.mock.calls[2][0] as Request;
      expect(retry1.headers.get("X-Requested-With")).toBe("XMLHttpRequest");
      expect(retry2.headers.get("X-Requested-With")).toBe("XMLHttpRequest");
    });
  });

  // -------------------------------------------------------------------------
  // Response interceptor: 403 SETUP_REQUIRED
  // -------------------------------------------------------------------------

  describe("response interceptor - 403 SETUP_REQUIRED", () => {
    it("redirects to /login on 403 SETUP_REQUIRED", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";
      await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      const response = new Response(
        JSON.stringify({ error: "SETUP_REQUIRED" }),
        { status: 403, headers: { "Content-Type": "application/json" } }
      );
      const request = new Request("http://localhost:3000/api/v1/repos");

      await interceptor(response, request);

      expect(window.location.href).toBe("/login");
    });

    it("does not redirect on 403 if already on /login", async () => {
      setupBrowserEnv({ pathname: "/login" });
      mockStorage["ak_active_instance"] = "local";
      await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      const response = new Response(
        JSON.stringify({ error: "SETUP_REQUIRED" }),
        { status: 403, headers: { "Content-Type": "application/json" } }
      );
      const request = new Request("http://localhost:3000/api/v1/repos");

      const result = await interceptor(response, request);
      // Should just pass through
      expect(result.status).toBe(403);
      expect(window.location.href).not.toBe("/login");
    });

    it("does not redirect on 403 if already on /change-password", async () => {
      setupBrowserEnv({ pathname: "/change-password" });
      mockStorage["ak_active_instance"] = "local";
      await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      const response = new Response(
        JSON.stringify({ error: "SETUP_REQUIRED" }),
        { status: 403, headers: { "Content-Type": "application/json" } }
      );
      const request = new Request("http://localhost:3000/api/v1/repos");

      const result = await interceptor(response, request);
      expect(result.status).toBe(403);
    });

    it("does not redirect on 403 if body is not SETUP_REQUIRED", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";
      await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      const response = new Response(
        JSON.stringify({ error: "FORBIDDEN" }),
        { status: 403, headers: { "Content-Type": "application/json" } }
      );
      const request = new Request("http://localhost:3000/api/v1/repos");

      const result = await interceptor(response, request);
      // Should not redirect, should continue to 401 check (which passes through since status is 403)
      expect(result.status).toBe(403);
    });

    it("handles non-JSON 403 response body gracefully", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";
      await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      const response = new Response("Not JSON body", {
        status: 403,
      });
      const request = new Request("http://localhost:3000/api/v1/repos");

      const result = await interceptor(response, request);
      // Should not throw, should fall through and return the response
      expect(result.status).toBe(403);
    });
  });

  // -------------------------------------------------------------------------
  // Response interceptor: 401 token refresh
  // -------------------------------------------------------------------------

  describe("response interceptor - 401 token refresh", () => {
    it("attempts token refresh on 401 for non-auth endpoints", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";

      const mockFetch = vi.fn();
      // First call: refresh endpoint returns success
      mockFetch.mockResolvedValueOnce(
        new Response("{}", { status: 200 })
      );
      // Second call: retried original request
      mockFetch.mockResolvedValueOnce(
        new Response("{}", { status: 200 })
      );
      vi.stubGlobal("fetch", mockFetch);

      await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      const response = new Response("Unauthorized", { status: 401 });
      const request = new Request("http://localhost:3000/api/v1/repos");

      const result = await interceptor(response, request);

      // Should have called fetch for refresh
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/v1/auth/refresh",
        expect.objectContaining({
          method: "POST",
          credentials: "include",
        })
      );
      // Should have retried the original request
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(result.status).toBe(200);
    });

    it("skips refresh for /auth/me endpoint", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";
      await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      const response = new Response("Unauthorized", { status: 401 });
      const request = new Request("http://localhost:3000/api/v1/auth/me");

      const result = await interceptor(response, request);
      expect(result.status).toBe(401);
    });

    it("skips refresh for /auth/refresh endpoint", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";
      await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      const response = new Response("Unauthorized", { status: 401 });
      const request = new Request(
        "http://localhost:3000/api/v1/auth/refresh"
      );

      const result = await interceptor(response, request);
      expect(result.status).toBe(401);
    });

    it("skips refresh for /auth/login endpoint", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";
      await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      const response = new Response("Unauthorized", { status: 401 });
      const request = new Request(
        "http://localhost:3000/api/v1/auth/login"
      );

      const result = await interceptor(response, request);
      expect(result.status).toBe(401);
    });

    const PROXIED = "http://localhost:3000/api/v1/instances/remote-1/proxy/api/v1/repos";

    it("refreshes the local session, not the remote one, when the local session expired (#829, #1227)", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "remote-1";

      const mockFetch = vi.fn();
      mockFetch.mockResolvedValueOnce(new Response("{}", { status: 401 })); // GET /instances
      mockFetch.mockResolvedValueOnce(new Response("{}", { status: 200 })); // refresh
      mockFetch.mockResolvedValueOnce(new Response("ok", { status: 200 })); // retry
      vi.stubGlobal("fetch", mockFetch);

      await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      const result = await interceptor(
        new Response("Unauthorized", { status: 401 }),
        new Request(PROXIED)
      );
      expect(mockFetch).toHaveBeenNthCalledWith(1, "/api/v1/instances", expect.anything());
      expect(mockFetch).toHaveBeenNthCalledWith(
        2,
        "/api/v1/auth/refresh",
        expect.objectContaining({ method: "POST", credentials: "include" })
      );
      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(result.status).toBe(200);
    });

    it("does not refresh or redirect when the remote rejected its key, and reports it (#1227)", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "remote-1";

      const mockFetch = vi.fn().mockResolvedValue(new Response("[]", { status: 200 }));
      vi.stubGlobal("fetch", mockFetch);
      const onRejected = vi.fn();
      (window as unknown as { dispatchEvent: typeof onRejected }).dispatchEvent = onRejected;

      const { REMOTE_KEY_REJECTED_EVENT } = await import("../sdk-client");
      expect(REMOTE_KEY_REJECTED_EVENT).toBe("ak:remote-key-rejected");
      const interceptor = responseInterceptors[0];
      const result = await interceptor(
        new Response("Unauthorized", { status: 401 }),
        new Request(PROXIED)
      );

      expect(result.status).toBe(401);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith("/api/v1/instances", expect.anything());
      expect(mockFetch.mock.calls.some(([u]) => String(u).includes("/auth/refresh"))).toBe(false);
      expect(onRejected).toHaveBeenCalledTimes(1);
      expect(onRejected.mock.calls[0][0].type).toBe("ak:remote-key-rejected");
      expect(window.location.href).toBe("/");
    });

    it("neither refreshes nor blames the key when the local check is inconclusive (#1227)", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "remote-1";

      const mockFetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
      vi.stubGlobal("fetch", mockFetch);
      const onRejected = vi.fn();
      (window as unknown as { dispatchEvent: typeof onRejected }).dispatchEvent = onRejected;

      await import("../sdk-client");
      const result = await responseInterceptors[0](
        new Response("Unauthorized", { status: 401 }),
        new Request(PROXIED)
      );

      expect(result.status).toBe(401);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(onRejected).not.toHaveBeenCalled();
      expect(window.location.href).toBe("/");
    });

    it("still refreshes a local-only request directly while a remote is active (#1227)", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "remote-1";

      const mockFetch = vi.fn();
      mockFetch.mockResolvedValueOnce(new Response("{}", { status: 200 })); // refresh
      mockFetch.mockResolvedValueOnce(new Response("ok", { status: 200 })); // retry
      vi.stubGlobal("fetch", mockFetch);

      await import("../sdk-client");
      const result = await responseInterceptors[0](
        new Response("Unauthorized", { status: 401 }),
        new Request("http://localhost:3000/api/v1/instances")
      );
      expect(mockFetch).toHaveBeenNthCalledWith(1, "/api/v1/auth/refresh", expect.anything());
      expect(result.status).toBe(200);
    });

    it("redirects to /login when refresh fails", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";

      const mockFetch = vi.fn();
      // Refresh endpoint returns 401 (not ok)
      mockFetch.mockResolvedValueOnce(
        new Response("Unauthorized", { status: 401 })
      );
      vi.stubGlobal("fetch", mockFetch);

      await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      const response = new Response("Unauthorized", { status: 401 });
      const request = new Request("http://localhost:3000/api/v1/repos");

      const result = await interceptor(response, request);

      expect(window.location.href).toBe("/login");
      expect(result.status).toBe(401);
    });

    it("waits for a silent SSO attempt before going to /login (#1382)", async () => {
      setupBrowserEnv();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 401 })));
      await import("../sdk-client");
      const { holdLoginRedirects, releaseLoginRedirects } = await import("../silent-sso");

      holdLoginRedirects();
      await send401(saveRequest());
      expect(window.location.href).toBe("/");
      releaseLoginRedirects();
      expect(window.location.href).toBe("/login");
    });

    it("does not redirect to /login when already on /login and refresh fails", async () => {
      setupBrowserEnv({ pathname: "/login", href: "/login" });
      mockStorage["ak_active_instance"] = "local";

      const mockFetch = vi.fn();
      mockFetch.mockRejectedValueOnce(new Error("Network error"));
      vi.stubGlobal("fetch", mockFetch);

      await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      const response = new Response("Unauthorized", { status: 401 });
      const request = new Request("http://localhost:3000/api/v1/repos");

      const result = await interceptor(response, request);

      // Should not change href since we are already on /login
      expect(window.location.href).toBe("/login");
      expect(result.status).toBe(401);
    });

    it("redirects to /login when refresh fetch throws a network error", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";

      const mockFetch = vi.fn();
      mockFetch.mockRejectedValueOnce(new Error("Network error"));
      vi.stubGlobal("fetch", mockFetch);

      await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      const response = new Response("Unauthorized", { status: 401 });
      const request = new Request("http://localhost:3000/api/v1/repos");

      const result = await interceptor(response, request);

      expect(window.location.href).toBe("/login");
      expect(result.status).toBe(401);
    });

    it("returns response as-is for non-401 non-403 status codes", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";
      await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      const response = new Response("OK", { status: 200 });
      const request = new Request("http://localhost:3000/api/v1/repos");

      const result = await interceptor(response, request);
      expect(result.status).toBe(200);
    });

    it("returns response as-is for 500 status codes", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";
      await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      const response = new Response("Internal Server Error", { status: 500 });
      const request = new Request("http://localhost:3000/api/v1/repos");

      const result = await interceptor(response, request);
      expect(result.status).toBe(500);
    });

    it("queues concurrent 401 requests and retries them after refresh completes", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";

      let resolveRefresh!: (value: Response) => void;
      const refreshPromise = new Promise<Response>((resolve) => {
        resolveRefresh = resolve;
      });

      const mockFetch = vi.fn();
      // First call: refresh endpoint (delayed)
      mockFetch.mockImplementationOnce(() => refreshPromise);
      // Second call: retry of first request (after refresh completes)
      mockFetch.mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }));
      // Third call: retry of second request (from subscriber)
      mockFetch.mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }));
      vi.stubGlobal("fetch", mockFetch);

      await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      const response1 = new Response("Unauthorized", { status: 401 });
      const response2 = new Response("Unauthorized", { status: 401 });
      const request1 = new Request("http://localhost:3000/api/v1/repos");
      const request2 = new Request("http://localhost:3000/api/v1/artifacts");

      // Fire the first 401 (starts the refresh)
      const result1Promise = interceptor(response1, request1);

      // Fire the second 401 (should queue as subscriber since isRefreshing is true)
      const result2Promise = interceptor(response2, request2);

      // Now resolve the refresh
      resolveRefresh(new Response("{}", { status: 200 }));

      const [result1, result2] = await Promise.all([result1Promise, result2Promise]);

      // Both should have succeeded after refresh
      expect(result1.status).toBe(200);
      expect(result2.status).toBe(200);

      // fetch should have been called 3 times: refresh + 2 retries
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });

    /** Send `request` the way the SDK does: interceptor, fetch (uses the body), interceptor. */
    async function send401(request: Request, body = "Invalid or expired token") {
      const sent = requestInterceptors[0](request);
      await sent.text();
      return responseInterceptors[0](new Response(body, { status: 401 }), sent);
    }
    const saveRequest = () =>
      new Request("http://localhost:3000/api/v1/auth/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: '{"name":"ci"}',
      });

    it("repeats a request with its original body (#1380)", async () => {
      setupBrowserEnv();
      const mockFetch = vi.fn().mockImplementation(async () => new Response("{}", { status: 200 }));
      vi.stubGlobal("fetch", mockFetch);
      await import("../sdk-client");

      const result = await send401(saveRequest());

      expect(result.status).toBe(200);
      expect(mockFetch).toHaveBeenCalledTimes(2);
      const repeated = mockFetch.mock.calls[1][0] as Request;
      expect(repeated.method).toBe("POST");
      expect(repeated.headers.get("Content-Type")).toBe("application/json");
      expect(await repeated.text()).toBe('{"name":"ci"}');
    });

    it("repeats once only, and hands on a second 401", async () => {
      setupBrowserEnv();
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce(new Response("{}", { status: 200 }))
        .mockResolvedValueOnce(new Response("second", { status: 401 }));
      vi.stubGlobal("fetch", mockFetch);
      await import("../sdk-client");

      const result = await send401(saveRequest());

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(await result.text()).toBe("second");
    });

    it.each(["Invalid password", "Invalid TOTP code", "Current password is incorrect"])(
      "does not send a typed secret again when the server answers %s",
      async (message) => {
        setupBrowserEnv();
        const mockFetch = vi.fn();
        vi.stubGlobal("fetch", mockFetch);
        await import("../sdk-client");

        const body = JSON.stringify({ code: "AUTH_ERROR", message });
        const result = await send401(saveRequest(), body);

        expect(mockFetch).not.toHaveBeenCalled();
        expect(await result.text()).toBe(body);
        expect(window.location.href).toBe("/");
      }
    );

    it.each(["sso/ldap/corp/login", "totp/verify"])(
      "does not send a refused sign-in to /auth/%s again",
      async (path) => {
        setupBrowserEnv();
        const mockFetch = vi.fn();
        vi.stubGlobal("fetch", mockFetch);
        await import("../sdk-client");

        const result = await send401(
          new Request(`http://localhost:3000/api/v1/auth/${path}`, { method: "POST", body: "{}" })
        );

        expect(result.status).toBe(401);
        expect(mockFetch).not.toHaveBeenCalled();
      }
    );

    it("does not refresh again for a 401 that arrives after the refresh", async () => {
      setupBrowserEnv();
      const mockFetch = vi.fn().mockImplementation(async () => new Response("{}", { status: 200 }));
      vi.stubGlobal("fetch", mockFetch);
      await import("../sdk-client");

      const late = requestInterceptors[0](saveRequest());
      await send401(saveRequest());
      const result = await responseInterceptors[0](new Response("", { status: 401 }), late);

      expect(result.status).toBe(200);
      const refreshes = mockFetch.mock.calls.filter(([u]) => String(u).endsWith("/auth/refresh"));
      expect(refreshes).toHaveLength(1);
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });

    it("answers every waiting request and goes to /login when the refresh fails", async () => {
      setupBrowserEnv();
      const mockFetch = vi.fn().mockResolvedValue(new Response("", { status: 401 }));
      vi.stubGlobal("fetch", mockFetch);
      await import("../sdk-client");

      const results = await Promise.all([send401(saveRequest()), send401(saveRequest())]);

      expect(results.map((r) => r.status)).toEqual([401, 401]);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(window.location.href).toBe("/login");
    });

    it.each([
      ["/repositories", "http://localhost:3000/api/v1/repositories", "/change-password"],
      ["/login", "http://localhost:3000/api/v1/repositories", "start"],
      ["/change-password", "http://localhost:3000/api/v1/repositories", "start"],
      ["/repositories", "http://localhost:3000/api/v1/instances/r1/proxy/api/v1/repositories", "start"],
    ])("on a 428, %s with a request to %s ends on %s (#1408)", async (pathname, url, href) => {
      setupBrowserEnv({ pathname, href: "start" });
      await import("../sdk-client");

      const response = new Response("Password change required", { status: 428 });
      expect(await responseInterceptors[0](response, new Request(url))).toBe(response);
      expect(window.location.href).toBe(href);
    });

    it("sends the browser to /login from renewSession only when a session has ended (#1381)", async () => {
      setupBrowserEnv();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 401 })));
      const { renewSession } = await import("../sdk-client");

      // Anonymous visitor of an instance with guest access.
      await expect(renewSession("/api/v1/things", "", performance.now())).resolves.toBe(false);
      expect(window.location.href).toBe("/");

      await responseInterceptors[0](
        new Response("{}", { status: 200 }),
        new Request("http://localhost:3000/api/v1/auth/me")
      );
      await expect(renewSession("/api/v1/things", "", performance.now())).resolves.toBe(false);
      expect(window.location.href).toBe("/login");
    });

    it("returns 401 directly when window is undefined (server-side)", async () => {
      setupServerEnv();
      await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      // Restore window for Response/Request constructors
      setupBrowserEnv();
      const response = new Response("Unauthorized", { status: 401 });
      const request = new Request("http://localhost:3000/api/v1/repos");

      // Temporarily remove window to simulate server-side check
      vi.stubGlobal("window", undefined);
      const result = await interceptor(response, request);
      expect(result.status).toBe(401);
    });
  });

  // -------------------------------------------------------------------------
  // Tab unfreeze mitigation (#558)
  // -------------------------------------------------------------------------

  describe("tab unfreeze mitigation (#558)", () => {
    it("retries the refresh once when the tab recently became visible, avoiding the redirect", async () => {
      vi.useFakeTimers();
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";
      const doc = setupDocument("visible");

      let refreshCalls = 0;
      const mockFetch = vi.fn((input: unknown) => {
        const url = typeof input === "string" ? input : (input as Request).url;
        if (url.includes("/auth/refresh")) {
          refreshCalls += 1;
          // First attempt goes out cookieless right after unfreeze and fails;
          // the retry after the debounce succeeds.
          return Promise.resolve(
            new Response(refreshCalls === 1 ? "Unauthorized" : "{}", {
              status: refreshCalls === 1 ? 401 : 200,
            })
          );
        }
        return Promise.resolve(new Response("{}", { status: 200 }));
      });
      vi.stubGlobal("fetch", mockFetch);

      const { initTabUnfreezeGuards, UNFREEZE_REFRESH_RETRY_DELAY_MS } =
        await import("../tab-unfreeze");
      await import("../sdk-client");
      initTabUnfreezeGuards();
      doc.fireVisibilityChange();

      const interceptor = responseInterceptors[0];
      const resultPromise = interceptor(
        new Response("Unauthorized", { status: 401 }),
        new Request("http://localhost:3000/api/v1/repos")
      );

      // The retry fires after the debounce; this also flushes the warm-up.
      await vi.advanceTimersByTimeAsync(UNFREEZE_REFRESH_RETRY_DELAY_MS + 100);
      const result = await resultPromise;

      expect(refreshCalls).toBe(2);
      expect(result.status).toBe(200);
      expect(window.location.href).not.toBe("/login");
    });

    it("redirects immediately without a retry when the tab was not recently unfrozen", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";

      const mockFetch = vi.fn();
      // Refresh endpoint returns 401 (not ok)
      mockFetch.mockResolvedValue(new Response("Unauthorized", { status: 401 }));
      vi.stubGlobal("fetch", mockFetch);

      await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      const result = await interceptor(
        new Response("Unauthorized", { status: 401 }),
        new Request("http://localhost:3000/api/v1/repos")
      );

      // Exactly one refresh attempt (no retry), then the redirect
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(window.location.href).toBe("/login");
      expect(result.status).toBe(401);
    });

    it("does not retry the refresh when the visibilitychange is stale", async () => {
      vi.useFakeTimers();
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "local";
      const doc = setupDocument("visible");

      let refreshCalls = 0;
      const mockFetch = vi.fn((input: unknown) => {
        const url = typeof input === "string" ? input : (input as Request).url;
        if (url.includes("/auth/refresh")) {
          refreshCalls += 1;
          return Promise.resolve(new Response("Unauthorized", { status: 401 }));
        }
        return Promise.resolve(new Response("{}", { status: 200 }));
      });
      vi.stubGlobal("fetch", mockFetch);

      const { initTabUnfreezeGuards, UNFREEZE_WINDOW_MS } = await import(
        "../tab-unfreeze"
      );
      await import("../sdk-client");
      initTabUnfreezeGuards();
      doc.fireVisibilityChange();

      // Move past the unfreeze window before the 401 happens
      await vi.advanceTimersByTimeAsync(UNFREEZE_WINDOW_MS + 1000);

      const interceptor = responseInterceptors[0];
      const result = await interceptor(
        new Response("Unauthorized", { status: 401 }),
        new Request("http://localhost:3000/api/v1/repos")
      );

      expect(refreshCalls).toBe(1);
      expect(window.location.href).toBe("/login");
      expect(result.status).toBe(401);
    });

    it("fires a disposable warm-up request to /auth/me when the tab becomes visible", async () => {
      vi.useFakeTimers();
      setupBrowserEnv();
      const doc = setupDocument("visible");

      const mockFetch = vi.fn();
      mockFetch.mockResolvedValue(new Response("{}", { status: 200 }));
      vi.stubGlobal("fetch", mockFetch);

      const { initTabUnfreezeGuards, UNFREEZE_WARMUP_DELAY_MS } = await import(
        "../tab-unfreeze"
      );
      initTabUnfreezeGuards();
      doc.fireVisibilityChange();

      // The warm-up is debounced so it does not race the visibility event
      expect(mockFetch).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(UNFREEZE_WARMUP_DELAY_MS);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/v1/auth/me",
        expect.objectContaining({
          method: "GET",
          credentials: "include",
        })
      );
    });

    it("does not fire a warm-up request when the tab becomes hidden", async () => {
      vi.useFakeTimers();
      setupBrowserEnv();
      const doc = setupDocument("hidden");

      const mockFetch = vi.fn();
      mockFetch.mockResolvedValue(new Response("{}", { status: 200 }));
      vi.stubGlobal("fetch", mockFetch);

      const { initTabUnfreezeGuards, UNFREEZE_WARMUP_DELAY_MS } = await import(
        "../tab-unfreeze"
      );
      initTabUnfreezeGuards();
      doc.fireVisibilityChange();
      await vi.advanceTimersByTimeAsync(UNFREEZE_WARMUP_DELAY_MS + 1000);

      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("swallows warm-up request failures (disposable by design)", async () => {
      vi.useFakeTimers();
      setupBrowserEnv();
      const doc = setupDocument("visible");

      const mockFetch = vi.fn();
      mockFetch.mockRejectedValue(new Error("Network error"));
      vi.stubGlobal("fetch", mockFetch);

      const { initTabUnfreezeGuards, UNFREEZE_WARMUP_DELAY_MS } = await import(
        "../tab-unfreeze"
      );
      initTabUnfreezeGuards();
      doc.fireVisibilityChange();

      // Must not surface an unhandled rejection
      await vi.advanceTimersByTimeAsync(UNFREEZE_WARMUP_DELAY_MS + 1000);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });

  // -------------------------------------------------------------------------
  // Interceptor registration
  // -------------------------------------------------------------------------

  describe("interceptor registration", () => {
    it("registers both request and response interceptors on module import", async () => {
      setupBrowserEnv();
      await import("../sdk-client");
      const { client } = await import("@artifact-keeper/sdk/client");
      expect(client.interceptors.request.use).toHaveBeenCalled();
      expect(client.interceptors.response.use).toHaveBeenCalled();
    });

    it("registers one request interceptor, the 401 and overload response interceptors, and one error interceptor", async () => {
      setupBrowserEnv();
      errorInterceptors.length = 0;
      await import("../sdk-client");
      expect(requestInterceptors).toHaveLength(1);
      expect(responseInterceptors).toHaveLength(2);
      expect(errorInterceptors).toHaveLength(1);
    });
  });

  // -------------------------------------------------------------------------
  // Exports
  // -------------------------------------------------------------------------

  describe("localSessionExpired (#1204)", () => {
    it("is true without asking anything when no remote instance is active", async () => {
      setupBrowserEnv();
      const mockFetch = vi.fn();
      vi.stubGlobal("fetch", mockFetch);
      const { localSessionExpired } = await import("../sdk-client");

      await expect(localSessionExpired()).resolves.toBe(true);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("asks the local instance registry, never the proxy, with credentials and the CSRF header", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "remote-1";
      const mockFetch = vi.fn().mockResolvedValue(new Response("[]", { status: 200 }));
      vi.stubGlobal("fetch", mockFetch);
      const { localSessionExpired, CSRF_HEADER_NAME, CSRF_HEADER_VALUE } = await import("../sdk-client");

      await localSessionExpired();
      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe("/api/v1/instances");
      expect(init).toMatchObject({ credentials: "include", headers: { [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE } });
    });

    it("is false when the local session is fine, so the 401 was the remote's", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "remote-1";
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("[]", { status: 200 })));
      const { localSessionExpired } = await import("../sdk-client");

      await expect(localSessionExpired()).resolves.toBe(false);
    });

    it("is true when the local backend refuses the session too", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "remote-1";
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 401 })));
      const { localSessionExpired } = await import("../sdk-client");

      await expect(localSessionExpired()).resolves.toBe(true);
    });

    it("is false when the local backend cannot be reached", async () => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "remote-1";
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
      const { localSessionExpired } = await import("../sdk-client");

      await expect(localSessionExpired()).resolves.toBe(false);
    });
  });

  describe("localSessionState (#1227)", () => {
    it.each([
      [200, "valid"],
      [401, "expired"],
      [500, "unknown"],
    ])("maps a %i from the local registry to %s", async (status, expected) => {
      setupBrowserEnv();
      mockStorage["ak_active_instance"] = "remote-1";
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status })));
      const { localSessionState } = await import("../sdk-client");

      await expect(localSessionState()).resolves.toBe(expected);
    });
  });

  describe("refreshSession (#1084)", () => {
    const refreshCalls = (mockFetch: ReturnType<typeof vi.fn>) =>
      mockFetch.mock.calls.filter(([url]) => String(url).includes("/auth/refresh"));

    it("posts to the refresh endpoint with credentials and reports success", async () => {
      setupBrowserEnv();
      const mockFetch = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
      vi.stubGlobal("fetch", mockFetch);
      const { refreshSession } = await import("../sdk-client");

      await expect(refreshSession()).resolves.toBe(true);
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/v1/auth/refresh",
        expect.objectContaining({ method: "POST", credentials: "include" }),
      );
    });

    it("reports failure when there is no valid refresh token", async () => {
      setupBrowserEnv();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 401 })));
      const { refreshSession } = await import("../sdk-client");

      await expect(refreshSession()).resolves.toBe(false);
    });

    it("shares one request between callers that overlap, so rotating tokens are not raced", async () => {
      setupBrowserEnv();
      let release: (r: Response) => void = () => {};
      const mockFetch = vi.fn().mockImplementation(
        () => new Promise<Response>((resolve) => { release = resolve; }),
      );
      vi.stubGlobal("fetch", mockFetch);
      const { refreshSession } = await import("../sdk-client");

      const first = refreshSession();
      const second = refreshSession();
      expect(refreshCalls(mockFetch)).toHaveLength(1);

      release(new Response("{}", { status: 200 }));
      await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    });

    it("lets a later refresh run once the earlier one has finished", async () => {
      setupBrowserEnv();
      const mockFetch = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
      vi.stubGlobal("fetch", mockFetch);
      const { refreshSession } = await import("../sdk-client");

      await refreshSession();
      await refreshSession();
      expect(refreshCalls(mockFetch)).toHaveLength(2);
    });

    it("is shared with the 401 interceptor: one refresh serves both", async () => {
      setupBrowserEnv();
      let release: (r: Response) => void = () => {};
      const mockFetch = vi.fn().mockImplementation((url: string) =>
        String(url).includes("/auth/refresh")
          ? new Promise<Response>((resolve) => { release = resolve; })
          : Promise.resolve(new Response("{}", { status: 200 })),
      );
      vi.stubGlobal("fetch", mockFetch);
      const { refreshSession } = await import("../sdk-client");
      const interceptor = responseInterceptors[0];

      const fromAuthProvider = refreshSession();
      const fromDataRequest = interceptor(
        new Response("Unauthorized", { status: 401 }),
        requestInterceptors[0](new Request("http://localhost:3000/api/v1/repositories")),
      );
      expect(refreshCalls(mockFetch)).toHaveLength(1);

      release(new Response("{}", { status: 200 }));
      await expect(fromAuthProvider).resolves.toBe(true);
      expect((await fromDataRequest).status).toBe(200);
      expect(refreshCalls(mockFetch)).toHaveLength(1);
    });
  });

  describe("exports", () => {
    it("exports client from the SDK", async () => {
      setupBrowserEnv();
      const mod = await import("../sdk-client");
      expect(mod.client).toBeDefined();
      expect(mod.client.setConfig).toBeDefined();
    });

    it("exports getActiveInstanceBaseUrl", async () => {
      setupBrowserEnv();
      const mod = await import("../sdk-client");
      expect(typeof mod.getActiveInstanceBaseUrl).toBe("function");
    });
  });
});

// ---------------------------------------------------------------------------
// Overload: 503 / 429 (#1281)
// ---------------------------------------------------------------------------

describe("sdk-client overload handling (#1281)", () => {
  const shed = (retryAfter = "0") =>
    new Response(JSON.stringify({ code: "POOL_EXHAUSTED", message: "busy" }), {
      status: 503,
      headers: { "Retry-After": retryAfter },
    });

  async function load() {
    await import("../sdk-client");
    // The 401 interceptor is first; the overload one is registered after it.
    return { overload: responseInterceptors[1], error: errorInterceptors[0] };
  }

  beforeEach(() => {
    vi.resetModules();
    requestInterceptors.length = 0;
    responseInterceptors.length = 0;
    errorInterceptors.length = 0;
    setupBrowserEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("retries a shed GET after Retry-After and hands on the success", async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", mockFetch);
    const { overload } = await load();
    const request = new Request("http://localhost:3000/api/v1/repositories");
    const result = await overload(shed(), request);
    expect(result.status).toBe(200);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect((mockFetch.mock.calls[0][0] as Request).url).toBe(request.url);
  });

  it("does not resend a mutation", async () => {
    const mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);
    const { overload } = await load();
    const request = new Request("http://localhost:3000/api/v1/repositories", {
      method: "POST",
      body: "{}",
    });
    const result = await overload(shed(), request);
    expect(result.status).toBe(503);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("passes other responses through untouched", async () => {
    const mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);
    const { overload } = await load();
    const response = new Response("nope", { status: 500 });
    expect(await overload(response, new Request("http://localhost:3000/x"))).toBe(response);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("puts status and Retry-After on the thrown SDK error", async () => {
    const { error } = await load();
    expect(error({ code: "POOL_EXHAUSTED", message: "busy" }, shed("6"))).toEqual({
      code: "POOL_EXHAUSTED",
      message: "busy",
      status: 503,
      retryAfter: 6,
    });
    const notFound = { code: "NOT_FOUND", message: "gone" };
    expect(error(notFound, new Response("", { status: 404 }))).toBe(notFound);
  });
});
