import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ---------------------------------------------------------------------------
// Mocks for next/server
// ---------------------------------------------------------------------------

const mockRewrite = vi.fn();
const mockNext = vi.fn();

interface MockResponse {
  type: string;
  args: unknown[];
  headers: {
    set: (key: string, value: string) => void;
    get: (key: string) => string | undefined;
    entries: () => [string, string][];
  };
}

function makeMockResponse(type: string, args: unknown[]): MockResponse {
  const headers = new Map<string, string>();
  return {
    type,
    args,
    headers: {
      set: (key, value) => void headers.set(key, value),
      get: (key) => headers.get(key),
      entries: () => [...headers.entries()],
    },
  };
}

vi.mock("next/server", () => ({
  NextResponse: {
    rewrite: (...args: unknown[]) => {
      mockRewrite(...args);
      return makeMockResponse("rewrite", args);
    },
    next: (...args: unknown[]) => {
      mockNext(...args);
      return makeMockResponse("next", args);
    },
  },
}));

const originalEnv = process.env;

beforeEach(() => {
  vi.resetModules();
  process.env = { ...originalEnv };
  delete process.env.AK_ENFORCE_HTTPS;
  mockRewrite.mockClear();
  mockNext.mockClear();
});

afterEach(() => {
  process.env = originalEnv;
  vi.unstubAllEnvs();
});

function createMockNextRequest(pathname: string, search = "") {
  return {
    nextUrl: { pathname, search },
  } as unknown as import("next/server").NextRequest;
}

/**
 * Asserts that the most recent NextResponse.rewrite() call targeted the given
 * path on the given backend origin (defaults to the docker-compose default).
 */
function expectRewriteTo(pathname: string, origin = "http://backend:8080") {
  expect(mockRewrite).toHaveBeenCalledTimes(1);
  const url = mockRewrite.mock.calls[0][0] as URL;
  expect(url.pathname).toBe(pathname);
  expect(url.origin).toBe(origin);
  return url;
}

/**
 * Returns the request headers the middleware forwarded via
 * `NextResponse.next|rewrite(url, { request: { headers } })` — this is how
 * the per-request nonce reaches Next.js's SSR.
 */
function forwardedRequestHeaders(mock: ReturnType<typeof vi.fn>): Headers {
  const init = mock.mock.calls[0][1] as
    | { request?: { headers?: Headers } }
    | undefined;
  // NextResponse.next(init) passes init as the FIRST argument.
  const first = mock.mock.calls[0][0] as
    | { request?: { headers?: Headers } }
    | URL;
  const headers =
    init?.request?.headers ??
    (first as { request?: { headers?: Headers } })?.request?.headers;
  expect(headers).toBeInstanceOf(Headers);
  return headers as Headers;
}

function responseCsp(result: MockResponse): string {
  const csp = result.headers.get("Content-Security-Policy");
  expect(csp).toBeTruthy();
  return csp as string;
}

describe("middleware proxying", () => {
  it("skips SSE event stream path and calls NextResponse.next()", async () => {
    const { middleware } = await import("../middleware");
    const request = createMockNextRequest("/api/v1/events/stream");
    const result = middleware(request) as unknown as MockResponse;

    expect(mockNext).toHaveBeenCalled();
    expect(mockRewrite).not.toHaveBeenCalled();
    expect(result.type).toBe("next");
  });

  it.each([
    ["/api/v1/events/stream/", "single trailing slash"],
    ["/api/v1/events/stream///", "multiple trailing slashes"],
  ])("skips SSE event stream path with %s variant (%s)", async (path) => {
    // skipTrailingSlashRedirect (set in next.config.ts) means trailing-slash
    // variants reach middleware verbatim instead of being 308'd to the
    // canonical form. The early-return must treat all variants equivalently,
    // otherwise SSE gets proxy-rewritten and the long-lived connection
    // breaks. The multi-slash case locks in the regex `/\/+$/` against
    // accidental refactors to a single-slash variant. See #337.
    const { middleware } = await import("../middleware");
    const request = createMockNextRequest(path);
    const result = middleware(request) as unknown as MockResponse;

    expect(mockNext).toHaveBeenCalled();
    expect(mockRewrite).not.toHaveBeenCalled();
    expect(result.type).toBe("next");
  });

  it("rewrites other API paths to backend", async () => {
    const { middleware } = await import("../middleware");
    const request = createMockNextRequest("/api/v1/users", "?page=1");
    middleware(request);

    expect(mockRewrite).toHaveBeenCalledTimes(1);
    const url = mockRewrite.mock.calls[0][0] as URL;
    expect(url.pathname).toBe("/api/v1/users");
    expect(url.search).toBe("?page=1");
    expect(url.origin).toBe("http://backend:8080");
  });

  it("rewrites /health to backend", async () => {
    const { middleware } = await import("../middleware");
    const request = createMockNextRequest("/health");
    middleware(request);

    expect(mockRewrite).toHaveBeenCalledTimes(1);
    const url = mockRewrite.mock.calls[0][0] as URL;
    expect(url.pathname).toBe("/health");
  });

  it("uses custom BACKEND_URL when set", async () => {
    process.env.BACKEND_URL = "http://custom-backend:9090";
    const { middleware } = await import("../middleware");
    const request = createMockNextRequest("/api/v1/repos");
    middleware(request);

    const url = mockRewrite.mock.calls[0][0] as URL;
    expect(url.origin).toBe("http://custom-backend:9090");
  });

  it("rewrites native format paths to backend", async () => {
    const { middleware } = await import("../middleware");

    const formatPaths = [
      "/pypi/my-repo/simple/",
      "/npm/my-repo/package",
      "/maven/my-repo/com/example/artifact",
      "/v2/my-repo/manifests/latest",
      "/helm/my-repo/index.yaml",
      "/cargo/my-repo/api/v1/crates",
      "/general/gh-mirror/jqlang/jq/releases/download/jq-1.7.1/jq-linux-amd64",
      // #996: served at top level by the backend, previously the SPA 404.
      "/bazel/my-cache/ac/0123abcd",
      "/pacman/my-repo/x86_64/my-repo.db",
      "/t/ak_token123/conda/my-channel/noarch/repodata.json",
    ];

    for (const path of formatPaths) {
      mockRewrite.mockClear();
      middleware(createMockNextRequest(path));
      expect(mockRewrite).toHaveBeenCalledTimes(1);
      const url = mockRewrite.mock.calls[0][0] as URL;
      expect(url.pathname).toBe(path);
      expect(url.origin).toBe("http://backend:8080");
    }
  });

  it("proxies exactly the top-level prefixes the backend's format_routes mounts (#996)", async () => {
    // Copy of the top-level `.nest(...)` prefixes in the backend's
    // `format_routes` (backend/src/api/routes.rs). `/api/cargo`, `/api/helm`
    // and `/conda/t` are nested under `/api` and `/conda` and need no entry.
    // When the backend mounts a new format, add it here AND to
    // PROXY_PATH_PREFIXES; this test fails if the two drift apart.
    const BACKEND_FORMAT_PREFIXES = [
      "/general", "/npm", "/maven", "/pypi", "/debian", "/nuget", "/rpm",
      "/cargo", "/gems", "/lfs", "/pub", "/go", "/helm", "/composer",
      "/conan", "/alpine", "/pacman", "/conda", "/t", "/swift", "/terraform",
      "/cocoapods", "/hex", "/huggingface", "/jetbrains", "/chef", "/puppet",
      "/ansible", "/cran", "/bazel", "/ivy", "/vscode", "/proto", "/incus",
      "/lxc", "/ext", "/agentplugins", "/mcp",
    ];
    // Mounted outside format_routes: the management API, health, and OCI.
    const NON_FORMAT_PREFIXES = ["/api", "/health", "/v2"];

    const { PROXY_PATH_PREFIXES } = await import("../middleware");
    expect([...PROXY_PATH_PREFIXES].sort()).toEqual(
      [...BACKEND_FORMAT_PREFIXES, ...NON_FORMAT_PREFIXES].sort(),
    );
    expect(new Set(PROXY_PATH_PREFIXES).size).toBe(PROXY_PATH_PREFIXES.length);
  });

  it("does not treat a page path that merely starts with a short prefix as proxied", async () => {
    // `/t` is a one-letter prefix; matching is per path segment, so a page
    // like /tokens (or /bazelisk) must still render in Next.js.
    const { middleware } = await import("../middleware");
    for (const path of ["/t", "/t/x/conda/c/noarch/repodata.json"]) {
      mockRewrite.mockClear();
      middleware(createMockNextRequest(path));
      expectRewriteTo(path);
    }
    for (const path of ["/tokens", "/bazelisk", "/pacmans"]) {
      mockNext.mockClear();
      mockRewrite.mockClear();
      middleware(createMockNextRequest(path));
      expect(mockRewrite).not.toHaveBeenCalled();
      expect(mockNext).toHaveBeenCalledTimes(1);
    }
  });

  it("rewrites Docker Registry v2 ping endpoint (bare /v2/) to backend", async () => {
    // The docker client hits `GET /v2/` (with trailing slash) for the API
    // version check during `docker login`. The proxy must forward this verbatim
    // so the backend's `WWW-Authenticate` challenge reaches the client. See
    // #1007 — combined with `skipTrailingSlashRedirect` in next.config.ts.
    const { middleware } = await import("../middleware");

    for (const path of ["/v2/", "/v2"]) {
      mockRewrite.mockClear();
      middleware(createMockNextRequest(path));
      expectRewriteTo(path);
    }
  });

  it("passes page routes through with NextResponse.next()", async () => {
    const { middleware } = await import("../middleware");

    for (const path of ["/", "/login", "/repositories", "/repositories/npm/my-repo/packages/lodash/1.0.0"]) {
      mockNext.mockClear();
      mockRewrite.mockClear();
      middleware(createMockNextRequest(path));
      expect(mockNext).toHaveBeenCalledTimes(1);
      expect(mockRewrite).not.toHaveBeenCalled();
    }
  });

  it("exports a catch-all matcher that excludes only Next.js internals", async () => {
    // The matcher must cover page routes (for runtime security headers, #679)
    // as well as the proxy paths; the middleware function itself decides
    // which is which.
    const { config } = await import("../middleware");
    expect(config.matcher).toHaveLength(1);
    const rule = config.matcher[0] as {
      source: string;
      missing: { type: string; key: string; value?: string }[];
    };
    expect(rule.source).toBe("/((?!_next/static|_next/image|favicon.ico).*)");
    // Prefetch responses are RSC payloads, not documents, and must not be
    // cached with a per-request nonce (#674).
    expect(rule.missing).toEqual([
      { type: "header", key: "next-router-prefetch" },
      { type: "header", key: "purpose", value: "prefetch" },
    ]);
  });
});

describe("middleware security headers (#679)", () => {
  it("emits the always-on baseline headers on page routes by default", async () => {
    const { middleware } = await import("../middleware");
    const result = middleware(
      createMockNextRequest("/repositories"),
    ) as unknown as MockResponse;

    expect(result.headers.get("X-Frame-Options")).toBe("DENY");
    expect(result.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(result.headers.get("Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(result.headers.get("Permissions-Policy")).toBe(
      "camera=(), microphone=(), geolocation=()",
    );
    expect(result.headers.get("Content-Security-Policy")).toContain(
      "default-src 'self'",
    );
  });

  it("emits the baseline headers on proxied API responses too", async () => {
    const { middleware } = await import("../middleware");
    const result = middleware(
      createMockNextRequest("/api/v1/users"),
    ) as unknown as MockResponse;

    expect(result.type).toBe("rewrite");
    expect(result.headers.get("X-Frame-Options")).toBe("DENY");
    expect(result.headers.get("Content-Security-Policy")).toContain(
      "default-src 'self'",
    );
  });

  it("emits the baseline headers on the SSE pass-through path", async () => {
    const { middleware } = await import("../middleware");
    const result = middleware(
      createMockNextRequest("/api/v1/events/stream"),
    ) as unknown as MockResponse;

    expect(result.type).toBe("next");
    expect(result.headers.get("X-Frame-Options")).toBe("DENY");
  });

  it("omits HSTS and upgrade-insecure-requests when AK_ENFORCE_HTTPS is unset", async () => {
    const { middleware } = await import("../middleware");
    const result = middleware(
      createMockNextRequest("/repositories"),
    ) as unknown as MockResponse;

    expect(result.headers.get("Strict-Transport-Security")).toBeUndefined();
    expect(result.headers.get("Content-Security-Policy")).not.toContain(
      "upgrade-insecure-requests",
    );
  });

  it.each(["true", "1"])(
    "emits HSTS and upgrade-insecure-requests when AK_ENFORCE_HTTPS=%s is set at runtime",
    async (value) => {
      // Set AFTER import to prove the flag is read per request, not at
      // module load (i.e. not baked in at build time).
      const { middleware } = await import("../middleware");
      process.env.AK_ENFORCE_HTTPS = value;
      const result = middleware(
        createMockNextRequest("/repositories"),
      ) as unknown as MockResponse;

      expect(result.headers.get("Strict-Transport-Security")).toBe(
        "max-age=31536000; includeSubDomains",
      );
      expect(result.headers.get("Content-Security-Policy")).toContain(
        "upgrade-insecure-requests",
      );
    },
  );

  it("applies the runtime HTTPS headers on proxied API responses as well", async () => {
    const { middleware } = await import("../middleware");
    process.env.AK_ENFORCE_HTTPS = "true";
    const result = middleware(
      createMockNextRequest("/api/v1/users"),
    ) as unknown as MockResponse;

    expect(result.type).toBe("rewrite");
    expect(result.headers.get("Strict-Transport-Security")).toBe(
      "max-age=31536000; includeSubDomains",
    );
  });

  it("stops emitting HSTS when the flag is removed at runtime", async () => {
    const { middleware } = await import("../middleware");
    process.env.AK_ENFORCE_HTTPS = "true";
    const on = middleware(
      createMockNextRequest("/repositories"),
    ) as unknown as MockResponse;
    expect(on.headers.get("Strict-Transport-Security")).toBeDefined();

    delete process.env.AK_ENFORCE_HTTPS;
    const off = middleware(
      createMockNextRequest("/repositories"),
    ) as unknown as MockResponse;
    expect(off.headers.get("Strict-Transport-Security")).toBeUndefined();
  });
});

describe("middleware CSP nonce (#674)", () => {
  it("sets a nonce-based script-src without 'unsafe-inline' on page responses", async () => {
    const { middleware } = await import("../middleware");
    const result = middleware(
      createMockNextRequest("/repositories"),
    ) as unknown as MockResponse;
    const csp = responseCsp(result);

    expect(csp).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    const scriptSrc = csp.split("; ").find((d) => d.startsWith("script-src"));
    expect(scriptSrc).toBeDefined();
    expect(scriptSrc).not.toContain("unsafe-inline");
    expect(csp).toContain("object-src 'self' blob:");
    expect(csp).toContain("frame-src 'self' blob:");
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toContain("connect-src 'self' https:");
  });

  it("generates a fresh nonce per request", async () => {
    const { middleware } = await import("../middleware");
    const csp1 = responseCsp(
      middleware(createMockNextRequest("/")) as unknown as MockResponse,
    );
    const csp2 = responseCsp(
      middleware(createMockNextRequest("/")) as unknown as MockResponse,
    );
    expect(csp1).not.toBe(csp2);
  });

  it("forwards the nonce and CSP on the request so Next.js can stamp framework scripts", async () => {
    const { middleware } = await import("../middleware");
    const result = middleware(
      createMockNextRequest("/repositories"),
    ) as unknown as MockResponse;
    const csp = responseCsp(result);
    const requestHeaders = forwardedRequestHeaders(mockNext);

    // The forwarded nonce must match the nonce in the response CSP —
    // otherwise Next.js stamps a different nonce than the policy allows.
    const nonce = requestHeaders.get("x-nonce");
    expect(nonce).toBeTruthy();
    expect(csp).toContain(`'nonce-${nonce}'`);
    expect(requestHeaders.get("content-security-policy")).toBe(csp);
  });

  it("forwards the nonce request headers on the proxy rewrite path too", async () => {
    const { middleware } = await import("../middleware");
    const result = middleware(
      createMockNextRequest("/api/v1/users"),
    ) as unknown as MockResponse;
    const csp = responseCsp(result);
    const requestHeaders = forwardedRequestHeaders(mockRewrite);

    expect(csp).toContain(`'nonce-${requestHeaders.get("x-nonce")}'`);
  });

  it("adds 'unsafe-eval' outside production (React dev-mode error stacks)", async () => {
    // vitest runs with NODE_ENV=test, i.e. not production.
    const { middleware } = await import("../middleware");
    const csp = responseCsp(
      middleware(createMockNextRequest("/")) as unknown as MockResponse,
    );
    expect(csp).toContain("'unsafe-eval'");
  });

  it("never emits 'unsafe-eval' in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { middleware } = await import("../middleware");
    const csp = responseCsp(
      middleware(createMockNextRequest("/")) as unknown as MockResponse,
    );
    expect(csp).not.toContain("unsafe-eval");
  });
});
