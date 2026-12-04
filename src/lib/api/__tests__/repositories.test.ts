import { describe, it, expect, vi, beforeEach } from "vitest";

const mockApiFetch = vi.fn();
const mockAssertData = vi.fn(<T,>(d: T) => d);
vi.mock("../fetch", () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
  assertData: <T,>(d: T) => mockAssertData(d),
  narrowEnum: <T extends string>(
    value: string,
    allowed: ReadonlySet<T>,
    fallback: T,
    warn?: string,
  ): T => {
    if (allowed.has(value as T)) return value as T;
    if (warn) console.warn(warn);
    return fallback;
  },
}));

// Mock the SDK imports that repositoriesApi uses for other methods
const mockListRepositories = vi.fn();
const mockGetRepository = vi.fn();
const mockCreateRepository = vi.fn();
const mockUpdateRepository = vi.fn();
const mockDeleteRepository = vi.fn();
const mockListVirtualMembers = vi.fn();
const mockAddVirtualMember = vi.fn();
const mockRemoveVirtualMember = vi.fn();
const mockUpdateVirtualMembers = vi.fn();
const mockGetCacheTtl = vi.fn();
const mockSetCacheTtl = vi.fn();
const mockCapabilities = vi.fn();
vi.mock("@artifact-keeper/sdk/client", () => ({
  client: { get: (...args: unknown[]) => mockCapabilities(...args) },
}));
vi.mock("@artifact-keeper/sdk", () => ({
  listRepositories: (...args: unknown[]) => mockListRepositories(...args),
  getRepository: (...args: unknown[]) => mockGetRepository(...args),
  createRepository: (...args: unknown[]) => mockCreateRepository(...args),
  updateRepository: (...args: unknown[]) => mockUpdateRepository(...args),
  deleteRepository: (...args: unknown[]) => mockDeleteRepository(...args),
  listVirtualMembers: (...args: unknown[]) => mockListVirtualMembers(...args),
  addVirtualMember: (...args: unknown[]) => mockAddVirtualMember(...args),
  removeVirtualMember: (...args: unknown[]) => mockRemoveVirtualMember(...args),
  updateVirtualMembers: (...args: unknown[]) => mockUpdateVirtualMembers(...args),
  getCacheTtl: (...args: unknown[]) => mockGetCacheTtl(...args),
  setCacheTtl: (...args: unknown[]) => mockSetCacheTtl(...args),
}));

vi.mock("@/lib/sdk-client", () => ({
  getActiveInstanceBaseUrl: () => "http://localhost:8080",
}));

import { confirmCreatedUpstreamMode, repositoriesApi, supportsAgePolicy } from "../repositories";

describe("RPM Repodata Depth API", () => {
  const capability = { supported: true, min: 0, max: 1023, default: 0 };
  const input = { key: "rpm-builds", name: "RPM builds", format: "rpm" as const, repo_type: "local" as const };
  beforeEach(() => {
    vi.clearAllMocks();
    mockCapabilities.mockResolvedValue({
      response: new Response(null, { status: 200 }),
      data: { rpm_repodata_depth: capability },
    });
  });

  it("uses the non-conflicting capability route", async () => {
    expect(await repositoriesApi.repodataSupport()).toEqual(capability);
    expect(mockCapabilities).toHaveBeenCalledWith({ url: "/api/v1/repositories/_/capabilities" });
    mockGetRepository.mockResolvedValue({ data: sdkRepo({ key: "capabilities" }) });
    await repositoriesApi.get("capabilities");
    expect(mockGetRepository).toHaveBeenCalledWith({ path: { key: "capabilities" } });
  });

  it.each([undefined, {}, { rpm_repodata_depth: false }, { rpm_repodata_depth: { ...capability, supported: false } }, { rpm_repodata_depth: { ...capability, max: "1023" } }, { rpm_repodata_depth: { ...capability, default: 1 } }])("blocks unconfirmed capability %j", async (data) => {
    mockCapabilities.mockResolvedValue({ response: new Response(null), data });
    await expect(repositoriesApi.create({ ...input, repodata_depth: 1 })).rejects.toThrow(/Upgrade/);
    expect(mockCreateRepository).not.toHaveBeenCalled();
  });

  it.each([400, 404, 401, 403, 500])("blocks writes on HTTP %i", async (status) => {
    mockCapabilities.mockResolvedValue({ response: new Response(null, { status }) });
    await expect(repositoriesApi.update(input.key, { repodata_depth: 1 })).rejects.toThrow(
      status === 401 || status === 403 ? /permissions/ : status === 500 ? /Cannot verify/ : /Upgrade/,
    );
    expect(mockUpdateRepository).not.toHaveBeenCalled();
  });

  it("reports a proxy error page as an HTTP status, not its body", async () => {
    mockCapabilities.mockResolvedValue({
      response: new Response("<html>Bad Gateway</html>", { status: 502 }),
      error: "<html>Bad Gateway</html>",
    });
    await expect(repositoriesApi.create({ ...input, repodata_depth: 1 })).rejects.toThrow(
      "Cannot verify RPM Repodata Depth support (HTTP 502).",
    );
    expect(mockCreateRepository).not.toHaveBeenCalled();
  });

  it("does not mistake transport failures for support", async () => {
    mockCapabilities.mockRejectedValue(new Error("Network unavailable"));
    await expect(repositoriesApi.create({ ...input, repodata_depth: 1 })).rejects.toThrow("Network unavailable");
    expect(mockCreateRepository).not.toHaveBeenCalled();
  });

  it("rechecks support on each explicit write and forwards depth without dropping GPG config", async () => {
    mockCreateRepository.mockResolvedValue({ data: sdkRepo({ repodata_depth: 1, repodata_depth_editable: true }) });
    const result = await repositoriesApi.create({ ...input, repodata_depth: 1, trusted_gpg_key: "public-key" });
    expect(result).toMatchObject({ repodata_depth: 1, repodata_depth_editable: true });
    expect(mockCreateRepository.mock.calls[0][0].body).toMatchObject({ repodata_depth: 1, trusted_gpg_key: "public-key" });
    mockCapabilities.mockResolvedValue({ response: new Response(null, { status: 404 }) });
    await expect(repositoriesApi.update(input.key, { repodata_depth: 0 })).rejects.toThrow(/Upgrade/);
    expect(mockCapabilities).toHaveBeenCalledTimes(2);
    expect(mockUpdateRepository).not.toHaveBeenCalled();
  });

  it("omits default-zero creation and unrelated update fields for old servers", async () => {
    mockCreateRepository.mockResolvedValue({ data: sdkRepo() });
    mockUpdateRepository.mockResolvedValue({ data: sdkRepo() });
    await repositoriesApi.create({ ...input, repodata_depth: 0 });
    await repositoriesApi.update(input.key, { name: "Renamed" });
    expect(mockCreateRepository.mock.calls[0][0].body).not.toHaveProperty("repodata_depth");
    expect(mockUpdateRepository.mock.calls[0][0].body).not.toHaveProperty("repodata_depth");
    expect(mockCapabilities).not.toHaveBeenCalled();
  });

  it.each([-1, 0.5, 1024, NaN, Infinity])("blocks invalid depth %s before mutation", async (repodata_depth) => {
    await expect(repositoriesApi.update(input.key, { repodata_depth })).rejects.toThrow(/whole number/);
    expect(mockUpdateRepository).not.toHaveBeenCalled();
  });

  it.each([0, 1, 1023])("updates and confirms depth %i, including a populated same-value no-op", async (repodata_depth) => {
    mockUpdateRepository.mockResolvedValue({ data: sdkRepo({ repodata_depth, repodata_depth_editable: false }) });
    expect(await repositoriesApi.update(input.key, { repodata_depth })).toMatchObject({ repodata_depth });
    expect(mockUpdateRepository.mock.calls[0][0].body).toHaveProperty("repodata_depth", repodata_depth);
  });

  it.each([
    "Cannot change repodata_depth while the repository contains artifacts (including deleted artifacts)",
    "Repodata depth requires a local RPM repository without curation, publications, or virtual membership",
  ])("preserves backend rejection: %s", async (message) => {
    mockUpdateRepository.mockResolvedValue({ error: { message } });
    await expect(repositoriesApi.update(input.key, { repodata_depth: 1 })).rejects.toEqual({ message });
  });

  it.each([{}, { repodata_depth: 0, repodata_depth_editable: true }])("never reports success for missing/mismatched write echo", async (fields) => {
    mockCreateRepository.mockResolvedValue({ data: sdkRepo(fields) });
    await expect(repositoriesApi.create({ ...input, repodata_depth: 1 })).rejects.toThrow(/may have been saved/);
    expect(mockCreateRepository).toHaveBeenCalledTimes(1);
  });

  it("adapts list/get values and legacy absence", async () => {
    const positive = sdkRepo({ repodata_depth: 2, repodata_depth_editable: false });
    mockListRepositories.mockResolvedValue({ data: { items: [positive, sdkRepo()], pagination: {} } });
    expect((await repositoriesApi.list()).items).toEqual([
      expect.objectContaining({ repodata_depth: 2, repodata_depth_editable: false }),
      expect.objectContaining({ repodata_depth: 0, repodata_depth_editable: false }),
    ]);
    mockGetRepository.mockResolvedValue({ data: positive });
    expect(await repositoriesApi.get(input.key)).toMatchObject({ repodata_depth: 2 });
  });

  it.each([{ repodata_depth: null }, { repodata_depth: -1, repodata_depth_editable: false }, { repodata_depth: "1", repodata_depth_editable: true }, { repodata_depth_editable: true }])("rejects malformed supplied fields %j", async (fields) => {
    mockGetRepository.mockResolvedValue({ data: sdkRepo(fields) });
    await expect(repositoriesApi.get(input.key)).rejects.toThrow(/Invalid repository Repodata Depth/);
  });
});

describe("repositoriesApi.updateUpstreamAuth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("sends PUT to the correct URL with the payload", async () => {
    mockApiFetch.mockResolvedValue(undefined);

    await repositoriesApi.updateUpstreamAuth("my-remote", {
      auth_type: "basic",
      username: "admin",
      password: "secret",
    });

    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/repositories/my-remote/upstream-auth",
      {
        method: "PUT",
        body: JSON.stringify({
          auth_type: "basic",
          username: "admin",
          password: "secret",
        }),
      }
    );
  });

  it("encodes the repo key in the URL path", async () => {
    mockApiFetch.mockResolvedValue(undefined);

    await repositoriesApi.updateUpstreamAuth("repo/with spaces", {
      auth_type: "none",
    });

    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/repositories/repo%2Fwith%20spaces/upstream-auth",
      expect.any(Object)
    );
  });

  it("sends bearer auth payload without username", async () => {
    mockApiFetch.mockResolvedValue(undefined);

    await repositoriesApi.updateUpstreamAuth("npm-proxy", {
      auth_type: "bearer",
      password: "token-value",
    });

    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/repositories/npm-proxy/upstream-auth",
      {
        method: "PUT",
        body: JSON.stringify({
          auth_type: "bearer",
          password: "token-value",
        }),
      }
    );
  });

  // #857 / backend 1.10.0 artifact-keeper#1559: the dynamic AWS auth types
  // carry a non-secret `aws` provider block and no password at all.
  it("sends the aws block for aws_ecr and no credential", async () => {
    mockApiFetch.mockResolvedValue(undefined);

    await repositoriesApi.updateUpstreamAuth("ecr-proxy", {
      auth_type: "aws_ecr",
      aws: { region: "us-east-1", registry_id: "123456789012" },
    });

    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/repositories/ecr-proxy/upstream-auth",
      {
        method: "PUT",
        body: JSON.stringify({
          auth_type: "aws_ecr",
          aws: { region: "us-east-1", registry_id: "123456789012" },
        }),
      }
    );
  });

  it("drops undefined optional aws fields from the aws_codeartifact body", async () => {
    mockApiFetch.mockResolvedValue(undefined);

    await repositoriesApi.updateUpstreamAuth("ca-proxy", {
      auth_type: "aws_codeartifact",
      aws: {
        region: "us-east-1",
        domain: "my-domain",
        domain_owner: undefined,
        duration_seconds: undefined,
      },
    });

    const [, init] = mockApiFetch.mock.calls[0] as [string, { body: string }];
    expect(JSON.parse(init.body)).toEqual({
      auth_type: "aws_codeartifact",
      aws: { region: "us-east-1", domain: "my-domain" },
    });
  });

  it("sends none auth type to remove authentication", async () => {
    mockApiFetch.mockResolvedValue(undefined);

    await repositoriesApi.updateUpstreamAuth("my-remote", {
      auth_type: "none",
    });

    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/repositories/my-remote/upstream-auth",
      {
        method: "PUT",
        body: JSON.stringify({ auth_type: "none" }),
      }
    );
  });

  it("propagates errors from apiFetch", async () => {
    mockApiFetch.mockRejectedValue(new Error("API error 401: Unauthorized"));

    await expect(
      repositoriesApi.updateUpstreamAuth("my-remote", { auth_type: "basic" })
    ).rejects.toThrow("API error 401: Unauthorized");
  });
});

describe("repositoriesApi.testUpstream", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("sends POST to the correct URL", async () => {
    mockApiFetch.mockResolvedValue({ success: true });

    await repositoriesApi.testUpstream("npm-proxy");

    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/repositories/npm-proxy/test-upstream",
      { method: "POST" }
    );
  });

  it("returns the response payload", async () => {
    mockApiFetch.mockResolvedValue({ success: true, message: "Connection OK" });

    const result = await repositoriesApi.testUpstream("npm-proxy");

    expect(result).toEqual({ success: true, message: "Connection OK" });
  });

  it("encodes the repo key in the URL path", async () => {
    mockApiFetch.mockResolvedValue({ success: false });

    await repositoriesApi.testUpstream("repo/special chars");

    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/repositories/repo%2Fspecial%20chars/test-upstream",
      { method: "POST" }
    );
  });

  it("returns failure response when upstream is unreachable", async () => {
    mockApiFetch.mockResolvedValue({
      success: false,
      message: "Connection refused",
    });

    const result = await repositoriesApi.testUpstream("broken-remote");

    expect(result).toEqual({
      success: false,
      message: "Connection refused",
    });
  });

  it("propagates errors from apiFetch", async () => {
    mockApiFetch.mockRejectedValue(new Error("API error 500: Internal Server Error"));

    await expect(
      repositoriesApi.testUpstream("npm-proxy")
    ).rejects.toThrow("API error 500: Internal Server Error");
  });
});

describe("repositoriesApi.create — upstream auth forwarding (regression #407)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // Minimum SDK response shape needed for `adaptRepository` after create.
  const successResponse = {
    data: {
      id: "r1",
      key: "maven-proxy",
      name: "Maven Proxy",
      description: null,
      format: "maven",
      repo_type: "remote",
      is_public: false,
      storage_used_bytes: 0,
      quota_bytes: null,
      upstream_url: "https://repo.maven.apache.org/maven2/",
      upstream_auth_type: "basic",
      upstream_auth_configured: true,
      created_at: "2025-01-01",
      updated_at: "2025-01-01",
    },
    error: undefined,
  };

  it("forwards upstream_auth_type/username/password to the SDK when basic auth is supplied", async () => {
    mockCreateRepository.mockResolvedValue(successResponse);

    await repositoriesApi.create({
      key: "maven-proxy",
      name: "Maven Proxy",
      format: "maven",
      repo_type: "remote",
      upstream_url: "https://repo.maven.apache.org/maven2/",
      upstream_auth_type: "basic",
      upstream_username: "deploy",
      upstream_password: "s3cret",
    });

    expect(mockCreateRepository).toHaveBeenCalledTimes(1);
    const call = mockCreateRepository.mock.calls[0]?.[0] as { body: Record<string, unknown> };
    expect(call).toBeDefined();
    expect(call.body).toMatchObject({
      upstream_auth_type: "basic",
      upstream_username: "deploy",
      upstream_password: "s3cret",
    });
  });

  it("forwards upstream_auth_type/password for bearer auth (no username)", async () => {
    mockCreateRepository.mockResolvedValue(successResponse);

    await repositoriesApi.create({
      key: "npm-proxy",
      name: "NPM Proxy",
      format: "npm",
      repo_type: "remote",
      upstream_url: "https://registry.npmjs.org/",
      upstream_auth_type: "bearer",
      upstream_password: "token-abc",
    });

    expect(mockCreateRepository).toHaveBeenCalledTimes(1);
    const call = mockCreateRepository.mock.calls[0]?.[0] as { body: Record<string, unknown> };
    expect(call.body).toMatchObject({
      upstream_auth_type: "bearer",
      upstream_password: "token-abc",
    });
  });

  it("does not include auth fields when no auth is supplied", async () => {
    mockCreateRepository.mockResolvedValue(successResponse);

    await repositoriesApi.create({
      key: "maven-anon",
      name: "Anon Maven",
      format: "maven",
      repo_type: "remote",
      upstream_url: "https://repo.maven.apache.org/maven2/",
    });

    expect(mockCreateRepository).toHaveBeenCalledTimes(1);
    const call = mockCreateRepository.mock.calls[0]?.[0] as { body: Record<string, unknown> };
    // These keys may be omitted entirely or set to undefined — either is fine.
    expect(call.body.upstream_auth_type).toBeUndefined();
    expect(call.body.upstream_username).toBeUndefined();
    expect(call.body.upstream_password).toBeUndefined();
  });
});

describe("repositoriesApi.narrowFormat (via get)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("warns and defaults to 'generic' when SDK reports an unknown format", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockGetRepository.mockResolvedValue({
      data: {
        id: "r1",
        key: "test-repo",
        name: "Test",
        description: null,
        format: "shiny-new-format",
        repo_type: "local",
        is_public: false,
        storage_used_bytes: 0,
        quota_bytes: null,
        upstream_url: null,
        upstream_auth_type: null,
        upstream_auth_configured: false,
        created_at: "2025-01-01",
        updated_at: "2025-01-01",
      },
      error: undefined,
    });

    const result = await repositoriesApi.get("test-repo");
    expect(result.format).toBe("generic");
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/unknown repository format "shiny-new-format"/)
    );
    warn.mockRestore();
  });

  // `jupyter` is a PyPI alias (artifact-keeper#3784, #833). Dropping it from
  // REPO_FORMATS would silently coerce every jupyter repo to 'generic' and
  // lose the PyPI tabs, package rendering and set-me-up guide.
  it("keeps the 'jupyter' alias format instead of coercing it to 'generic'", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockGetRepository.mockResolvedValue({
      data: {
        id: "r1",
        key: "lab-ext",
        name: "JupyterLab Extensions",
        description: null,
        format: "jupyter",
        repo_type: "local",
        is_public: true,
        storage_used_bytes: 0,
        quota_bytes: null,
        upstream_url: null,
        upstream_auth_type: null,
        upstream_auth_configured: false,
        created_at: "2025-01-01",
        updated_at: "2025-01-01",
      },
      error: undefined,
    });

    const result = await repositoriesApi.get("lab-ext");
    expect(result.format).toBe("jupyter");
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
  it.each(["github", "mise", "aqua"] as const)("preserves the %s mirror format", async (format) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockGetRepository.mockResolvedValue({
      data: {
        id: "r1",
        key: "lab-ext",
        name: "JupyterLab Extensions",
        description: null,
        format,
        repo_type: "local",
        is_public: true,
        storage_used_bytes: 0,
        quota_bytes: null,
        upstream_url: null,
        upstream_auth_type: null,
        upstream_auth_configured: false,
        created_at: "2025-01-01",
        updated_at: "2025-01-01",
      },
      error: undefined,
    });

    const result = await repositoriesApi.get("lab-ext");
    expect(result.format).toBe(format);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// Cache TTL methods (#448) — getCacheTtl / setCacheTtl
// ---------------------------------------------------------------------------

describe("repositoriesApi.getCacheTtl", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns the SDK response on success", async () => {
    mockGetCacheTtl.mockResolvedValue({
      data: { repository_key: "pypi-remote", cache_ttl_seconds: 3600 },
      error: undefined,
    });
    const result = await repositoriesApi.getCacheTtl("pypi-remote");
    expect(result).toEqual({
      repository_key: "pypi-remote",
      cache_ttl_seconds: 3600,
    });
    expect(mockGetCacheTtl).toHaveBeenCalledWith({
      path: { key: "pypi-remote" },
    });
  });

  it("throws on SDK error", async () => {
    mockGetCacheTtl.mockResolvedValue({ data: undefined, error: "boom" });
    await expect(repositoriesApi.getCacheTtl("pypi-remote")).rejects.toBe("boom");
  });
});

describe("repositoriesApi.setCacheTtl", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("PUTs the new TTL via the SDK with the correct body shape", async () => {
    mockSetCacheTtl.mockResolvedValue({
      data: { repository_key: "pypi-remote", cache_ttl_seconds: 7200 },
      error: undefined,
    });
    const result = await repositoriesApi.setCacheTtl("pypi-remote", 7200);
    expect(result).toEqual({
      repository_key: "pypi-remote",
      cache_ttl_seconds: 7200,
    });
    expect(mockSetCacheTtl).toHaveBeenCalledWith({
      path: { key: "pypi-remote" },
      // Body field name must match SetCacheTtlRequest (`cache_ttl_seconds`),
      // not e.g. the legacy `value` form that the docs PR #71 corrected.
      body: { cache_ttl_seconds: 7200 },
    });
  });

  it("throws on SDK error (e.g. 400 for non-Remote repo)", async () => {
    mockSetCacheTtl.mockResolvedValue({
      data: undefined,
      error: {
        message:
          "cache_ttl is only configurable on remote (proxy) repositories",
      },
    });
    await expect(
      repositoriesApi.setCacheTtl("local-repo", 3600)
    ).rejects.toMatchObject({
      message: expect.stringMatching(/remote \(proxy\) repositories/),
    });
  });
});

// ---------------------------------------------------------------------------
// Repository CRUD: list / update / delete
// ---------------------------------------------------------------------------

const sdkRepo = (overrides: Record<string, unknown> = {}) => ({
  id: "r1",
  key: "maven-local",
  name: "Maven Local",
  description: "desc",
  format: "maven",
  repo_type: "local",
  is_public: true,
  storage_used_bytes: 100,
  quota_bytes: 1000,
  upstream_url: null,
  upstream_auth_type: null,
  upstream_auth_configured: false,
  created_at: "2025-01-01",
  updated_at: "2025-01-02",
  ...overrides,
});

describe("repositoriesApi.list", () => {
  beforeEach(() => vi.clearAllMocks());

  it("adapts the list and forwards query params", async () => {
    mockListRepositories.mockResolvedValue({
      data: {
        items: [sdkRepo(), sdkRepo({ id: "r2", key: "pypi-remote", format: "pypi", repo_type: "remote" })],
        pagination: { page: 1, per_page: 20, total: 2, total_pages: 1 },
      },
      error: undefined,
    });

    const result = await repositoriesApi.list({ page: 1, per_page: 20, format: "maven" });

    expect(mockListRepositories).toHaveBeenCalledWith({
      query: { page: 1, per_page: 20, format: "maven" },
    });
    expect(result.items).toHaveLength(2);
    expect(result.items[0].key).toBe("maven-local");
    expect(result.items[1].repo_type).toBe("remote");
    expect(result.pagination.total).toBe(2);
  });

  it("defaults params to an empty object", async () => {
    mockListRepositories.mockResolvedValue({
      data: { items: [], pagination: { page: 1, per_page: 20, total: 0, total_pages: 0 } },
      error: undefined,
    });
    await repositoriesApi.list();
    expect(mockListRepositories).toHaveBeenCalledWith({ query: {} });
  });

  it("coerces null optional fields to undefined during adaptation", async () => {
    mockListRepositories.mockResolvedValue({
      data: {
        items: [sdkRepo({ description: null, quota_bytes: null, upstream_url: null })],
        pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 },
      },
      error: undefined,
    });
    const result = await repositoriesApi.list();
    expect(result.items[0].description).toBeUndefined();
    expect(result.items[0].quota_bytes).toBeUndefined();
    expect(result.items[0].upstream_url).toBeUndefined();
  });

  it("throws on SDK error", async () => {
    mockListRepositories.mockResolvedValue({ data: undefined, error: new Error("list failed") });
    await expect(repositoriesApi.list()).rejects.toThrow("list failed");
  });
});

describe("repositoriesApi.update", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends only the updatable fields and adapts the response", async () => {
    mockUpdateRepository.mockResolvedValue({ data: sdkRepo({ name: "Renamed" }), error: undefined });

    const result = await repositoriesApi.update("maven-local", {
      name: "Renamed",
      description: "new desc",
      is_public: false,
      quota_bytes: 5000,
      key: "maven-local",
    });

    expect(mockUpdateRepository).toHaveBeenCalledWith({
      path: { key: "maven-local" },
      body: {
        name: "Renamed",
        description: "new desc",
        is_public: false,
        quota_bytes: 5000,
        key: "maven-local",
      },
    });
    expect(result.name).toBe("Renamed");
  });

  it("throws on SDK error", async () => {
    mockUpdateRepository.mockResolvedValue({ data: undefined, error: new Error("update failed") });
    await expect(repositoriesApi.update("maven-local", { name: "x" })).rejects.toThrow("update failed");
  });

  it("forwards versioning_enabled to the update body (#571)", async () => {
    mockUpdateRepository.mockResolvedValue({
      data: sdkRepo({ format: "generic", versioning_enabled: true }),
      error: undefined,
    });

    const result = await repositoriesApi.update("configs", {
      versioning_enabled: true,
    });

    expect(mockUpdateRepository).toHaveBeenCalledWith({
      path: { key: "configs" },
      body: expect.objectContaining({ versioning_enabled: true }),
    });
    expect(result.versioning_enabled).toBe(true);
  });

  it("returns the repository once the backend applied a project change", async () => {
    mockUpdateRepository.mockResolvedValue({ data: sdkRepo({ project_id: "p2" }), error: undefined });
    const result = await repositoriesApi.update("maven-local", { project_id: "p2" });
    expect(result.project_id).toBe("p2");

    mockUpdateRepository.mockResolvedValue({ data: sdkRepo(), error: undefined });
    const cleared = await repositoriesApi.update("maven-local", { project_id: null });
    expect(cleared.project_id).toBeUndefined();
  });

  it("throws when the backend ignored an unassign (before 1.11.2)", async () => {
    mockUpdateRepository.mockResolvedValue({ data: sdkRepo({ project_id: "p1" }), error: undefined });
    await expect(repositoriesApi.update("maven-local", { project_id: null })).rejects.toThrow(
      /did not apply the project change/,
    );
  });

  it("throws when the backend ignored an assign", async () => {
    mockUpdateRepository.mockResolvedValue({ data: sdkRepo({ project_id: "p1" }), error: undefined });
    await expect(repositoriesApi.update("maven-local", { project_id: "p2" })).rejects.toThrow(
      /did not apply the project change/,
    );
  });

  it("omits versioning_enabled from the body when not provided so the flag is left unchanged", async () => {
    mockUpdateRepository.mockResolvedValue({ data: sdkRepo(), error: undefined });

    await repositoriesApi.update("maven-local", { name: "Renamed" });

    const body = mockUpdateRepository.mock.calls[0][0].body;
    expect(body.versioning_enabled).toBeUndefined();
  });
});

describe("repositoriesApi adaptation of versioning_enabled (#571)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("exposes versioning_enabled from the response", async () => {
    mockGetRepository.mockResolvedValue({
      data: sdkRepo({ format: "generic", versioning_enabled: true }),
      error: undefined,
    });
    const repo = await repositoriesApi.get("configs");
    expect(repo.versioning_enabled).toBe(true);
  });

  it("defaults versioning_enabled to false when the backend omits it", async () => {
    mockGetRepository.mockResolvedValue({ data: sdkRepo(), error: undefined });
    const repo = await repositoriesApi.get("maven-local");
    expect(repo.versioning_enabled).toBe(false);
  });
});

describe("repositoriesApi.delete", () => {
  beforeEach(() => vi.clearAllMocks());

  it("calls deleteRepository with the key path", async () => {
    mockDeleteRepository.mockResolvedValue({ error: undefined });
    await repositoriesApi.delete("maven-local");
    expect(mockDeleteRepository).toHaveBeenCalledWith({ path: { key: "maven-local" } });
  });

  it("returns null for the empty 200/204 of a 1.11.x backend (#1048)", async () => {
    mockDeleteRepository.mockResolvedValue({ data: undefined, error: undefined });
    await expect(repositoriesApi.delete("maven-local")).resolves.toBeNull();
  });

  it("returns the background job a 1.12.0 backend answers 202 with (#1048)", async () => {
    mockDeleteRepository.mockResolvedValue({
      data: {
        id: "job-1",
        job_type: "repository_delete",
        status: "pending",
        phase: "queued",
        repository_key: "maven-local",
        status_url: "/api/v1/repository-deletions/job-1",
      },
      error: undefined,
    });
    await expect(repositoriesApi.delete("maven-local")).resolves.toMatchObject({
      id: "job-1",
      status: "pending",
    });
  });

  it("throws on SDK error", async () => {
    mockDeleteRepository.mockResolvedValue({ error: new Error("delete failed") });
    await expect(repositoriesApi.delete("maven-local")).rejects.toThrow("delete failed");
  });
});

describe("repositoriesApi.create error path", () => {
  beforeEach(() => vi.clearAllMocks());

  it("throws on SDK error", async () => {
    mockCreateRepository.mockResolvedValue({ data: undefined, error: new Error("create failed") });
    await expect(
      repositoriesApi.create({ key: "k", name: "n", format: "maven", repo_type: "local" })
    ).rejects.toThrow("create failed");
  });
});

// ---------------------------------------------------------------------------
// Virtual member management
// ---------------------------------------------------------------------------

describe("repositoriesApi virtual members", () => {
  beforeEach(() => vi.clearAllMocks());

  const sdkMember = (overrides: Record<string, unknown> = {}) => ({
    id: "m1",
    member_repo_id: "rid1",
    member_repo_key: "maven-local",
    priority: 1,
    created_at: "2025-01-01",
    ...overrides,
  });

  it("listMembers adapts the members list", async () => {
    mockListVirtualMembers.mockResolvedValue({
      data: { members: [sdkMember(), sdkMember({ id: "m2", member_repo_key: "pypi-local", priority: 2 })] },
      error: undefined,
    });
    const result = await repositoriesApi.listMembers("virt-1");
    expect(mockListVirtualMembers).toHaveBeenCalledWith({ path: { key: "virt-1" } });
    expect(result.members).toHaveLength(2);
    expect(result.members[0].member_repo_key).toBe("maven-local");
    expect(result.members[0].virtual_repo_id).toBe("");
  });

  it("listMembers throws on SDK error", async () => {
    mockListVirtualMembers.mockResolvedValue({ data: undefined, error: new Error("nope") });
    await expect(repositoriesApi.listMembers("virt-1")).rejects.toThrow("nope");
  });

  it("addMember sends key, member_key and priority and adapts the result", async () => {
    mockAddVirtualMember.mockResolvedValue({ data: sdkMember({ priority: 5 }), error: undefined });
    const result = await repositoriesApi.addMember("virt-1", "maven-local", 5);
    expect(mockAddVirtualMember).toHaveBeenCalledWith({
      path: { key: "virt-1" },
      body: { member_key: "maven-local", priority: 5 },
    });
    expect(result.priority).toBe(5);
  });

  it("addMember works without an explicit priority", async () => {
    mockAddVirtualMember.mockResolvedValue({ data: sdkMember(), error: undefined });
    await repositoriesApi.addMember("virt-1", "maven-local");
    expect(mockAddVirtualMember).toHaveBeenCalledWith({
      path: { key: "virt-1" },
      body: { member_key: "maven-local", priority: undefined },
    });
  });

  it("addMember throws on SDK error", async () => {
    mockAddVirtualMember.mockResolvedValue({ data: undefined, error: new Error("add failed") });
    await expect(repositoriesApi.addMember("virt-1", "maven-local")).rejects.toThrow("add failed");
  });

  it("removeMember calls the SDK with both keys", async () => {
    mockRemoveVirtualMember.mockResolvedValue({ error: undefined });
    await repositoriesApi.removeMember("virt-1", "maven-local");
    expect(mockRemoveVirtualMember).toHaveBeenCalledWith({
      path: { key: "virt-1", member_key: "maven-local" },
    });
  });

  it("removeMember throws on SDK error", async () => {
    mockRemoveVirtualMember.mockResolvedValue({ error: new Error("remove failed") });
    await expect(repositoriesApi.removeMember("virt-1", "maven-local")).rejects.toThrow("remove failed");
  });

  it("reorderMembers sends the new priorities and adapts the result", async () => {
    mockUpdateVirtualMembers.mockResolvedValue({
      data: { members: [sdkMember({ priority: 1 }), sdkMember({ id: "m2", priority: 2 })] },
      error: undefined,
    });
    const result = await repositoriesApi.reorderMembers("virt-1", [
      { member_key: "maven-local", priority: 1 },
      { member_key: "pypi-local", priority: 2 },
    ]);
    expect(mockUpdateVirtualMembers).toHaveBeenCalledWith({
      path: { key: "virt-1" },
      body: { members: [
        { member_key: "maven-local", priority: 1 },
        { member_key: "pypi-local", priority: 2 },
      ] },
    });
    expect(result.members).toHaveLength(2);
  });

  it("reorderMembers throws on SDK error", async () => {
    mockUpdateVirtualMembers.mockResolvedValue({ data: undefined, error: new Error("reorder failed") });
    await expect(
      repositoriesApi.reorderMembers("virt-1", [{ member_key: "x", priority: 1 }])
    ).rejects.toThrow("reorder failed");
  });
});

// ---------------------------------------------------------------------------
// Routing rules (#263)
// ---------------------------------------------------------------------------

describe("repositoriesApi routing rules", () => {
  beforeEach(() => vi.clearAllMocks());

  it("getRoutingRules issues a GET to the routing-rules endpoint", async () => {
    mockApiFetch.mockResolvedValue({ repository_key: "npm-proxy", rules: [] });
    const result = await repositoriesApi.getRoutingRules("npm-proxy");
    expect(mockApiFetch).toHaveBeenCalledWith("/api/v1/repositories/npm-proxy/routing-rules");
    expect(result.repository_key).toBe("npm-proxy");
  });

  it("getRoutingRules encodes the repo key", async () => {
    mockApiFetch.mockResolvedValue({ repository_key: "a/b", rules: [] });
    await repositoriesApi.getRoutingRules("a/b");
    expect(mockApiFetch).toHaveBeenCalledWith("/api/v1/repositories/a%2Fb/routing-rules");
  });

  it("setRoutingRules POSTs the rules array", async () => {
    const rules = [{ path_pattern: "^/a/(.*)$", rewrite_to: "/b/$1" }];
    mockApiFetch.mockResolvedValue({ repository_key: "npm-proxy", rules });
    const result = await repositoriesApi.setRoutingRules("npm-proxy", rules);
    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/repositories/npm-proxy/routing-rules",
      { method: "POST", body: JSON.stringify({ rules }) }
    );
    expect(result.rules).toEqual(rules);
  });

  it("deleteRoutingRules issues a DELETE", async () => {
    mockApiFetch.mockResolvedValue(undefined);
    await repositoriesApi.deleteRoutingRules("npm-proxy");
    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/repositories/npm-proxy/routing-rules",
      { method: "DELETE" }
    );
  });

  it("propagates errors from apiFetch", async () => {
    mockApiFetch.mockRejectedValue(new Error("routing boom"));
    await expect(repositoriesApi.getRoutingRules("npm-proxy")).rejects.toThrow("routing boom");
  });
});

// ---------------------------------------------------------------------------
// Release target (#260) + age policy (#265)
// ---------------------------------------------------------------------------

describe("repositoriesApi.getReleaseTarget", () => {
  beforeEach(() => vi.clearAllMocks());

  it("GETs the promotion release-target endpoint", async () => {
    mockApiFetch.mockResolvedValue({
      linked: true,
      release_repository_key: "maven-release",
      release_repository_id: "rel-1",
    });
    const result = await repositoriesApi.getReleaseTarget("staging-repo");
    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/promotion/repositories/staging-repo/release-target"
    );
    expect(result.release_repository_key).toBe("maven-release");
  });

  it("encodes the repo key", async () => {
    mockApiFetch.mockResolvedValue({ linked: false, release_repository_key: null, release_repository_id: null });
    await repositoriesApi.getReleaseTarget("a/b");
    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/promotion/repositories/a%2Fb/release-target"
    );
  });

  it("propagates errors from apiFetch", async () => {
    mockApiFetch.mockRejectedValue(new Error("release-target boom"));
    await expect(repositoriesApi.getReleaseTarget("staging-repo")).rejects.toThrow(
      "release-target boom"
    );
  });
});

describe("repositoriesApi.setReleaseTarget", () => {
  beforeEach(() => vi.clearAllMocks());

  it("PATCHes the release_repository_key and adapts the returned repo", async () => {
    mockApiFetch.mockResolvedValue(sdkRepo({ key: "staging-repo" }));
    const result = await repositoriesApi.setReleaseTarget("staging-repo", "maven-release");
    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/repositories/staging-repo",
      { method: "PATCH", body: JSON.stringify({ release_repository_key: "maven-release" }) }
    );
    expect(result.key).toBe("staging-repo");
  });

  it("sends an empty string to unlink the release target", async () => {
    mockApiFetch.mockResolvedValue(sdkRepo({ key: "staging-repo" }));
    await repositoriesApi.setReleaseTarget("staging-repo", "");
    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/repositories/staging-repo",
      { method: "PATCH", body: JSON.stringify({ release_repository_key: "" }) }
    );
  });
});

// ---------------------------------------------------------------------------
// 1.6.0 format-specific config (#602): RPM GPG (#2568), Debian (#2407…),
// npm scope policy (#2424)
// ---------------------------------------------------------------------------

describe("repositoriesApi.create — 1.6.0 format config (#602)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("forwards the RPM trusted_gpg_key to the SDK create body", async () => {
    mockCreateRepository.mockResolvedValue({
      data: sdkRepo({ format: "rpm", has_trusted_gpg_key: true }),
      error: undefined,
    });
    await repositoriesApi.create({
      key: "rpm-proxy",
      name: "RPM Proxy",
      format: "rpm",
      repo_type: "remote",
      trusted_gpg_key: "-----BEGIN PGP PUBLIC KEY BLOCK-----",
    });
    const body = mockCreateRepository.mock.calls[0][0].body;
    expect(body.trusted_gpg_key).toBe(
      "-----BEGIN PGP PUBLIC KEY BLOCK-----"
    );
  });

  it("forwards Debian apt_* + debian filter config", async () => {
    mockCreateRepository.mockResolvedValue({
      data: sdkRepo({ format: "debian" }),
      error: undefined,
    });
    await repositoriesApi.create({
      key: "deb-proxy",
      name: "Deb Proxy",
      format: "debian",
      repo_type: "remote",
      apt_origin: "acme",
      apt_label: "Acme",
      debian: { distribution_paths: ["bookworm"], components: ["main"], architectures: ["amd64"] },
    });
    const body = mockCreateRepository.mock.calls[0][0].body;
    expect(body.apt_origin).toBe("acme");
    expect(body.apt_label).toBe("Acme");
    expect(body.debian).toEqual({
      distribution_paths: ["bookworm"],
      components: ["main"],
      architectures: ["amd64"],
    });
  });

  it("forwards npm scope policy fields", async () => {
    mockCreateRepository.mockResolvedValue({
      data: sdkRepo({ format: "npm", repo_type: "virtual" }),
      error: undefined,
    });
    await repositoriesApi.create({
      key: "npm-virt",
      name: "NPM Virtual",
      format: "npm",
      repo_type: "virtual",
      npm_allowed_scopes: ["@acme"],
      npm_allowed_name_patterns: ["internal-*"],
      npm_allow_unscoped: false,
    });
    const body = mockCreateRepository.mock.calls[0][0].body;
    expect(body.npm_allowed_scopes).toEqual(["@acme"]);
    expect(body.npm_allowed_name_patterns).toEqual(["internal-*"]);
    expect(body.npm_allow_unscoped).toBe(false);
  });
});

describe("repositoriesApi.update — 1.6.0 format config (#602)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("forwards a trusted_gpg_key string to set it", async () => {
    mockUpdateRepository.mockResolvedValue({
      data: sdkRepo({ format: "rpm", has_trusted_gpg_key: true }),
      error: undefined,
    });
    await repositoriesApi.update("rpm-proxy", { trusted_gpg_key: "KEY" });
    const body = mockUpdateRepository.mock.calls[0][0].body;
    expect(body.trusted_gpg_key).toBe("KEY");
  });

  it("preserves an explicit null trusted_gpg_key (three-way clear)", async () => {
    mockUpdateRepository.mockResolvedValue({
      data: sdkRepo({ format: "rpm", has_trusted_gpg_key: false }),
      error: undefined,
    });
    await repositoriesApi.update("rpm-proxy", { trusted_gpg_key: null });
    const body = mockUpdateRepository.mock.calls[0][0].body;
    expect(body.trusted_gpg_key).toBeNull();
  });

  it("forwards debian + npm config on update", async () => {
    mockUpdateRepository.mockResolvedValue({
      data: sdkRepo({ format: "npm", repo_type: "remote" }),
      error: undefined,
    });
    await repositoriesApi.update("npm-remote", {
      npm_allowed_scopes: ["@acme"],
      npm_allow_unscoped: true,
      debian: { components: ["main"] },
    });
    const body = mockUpdateRepository.mock.calls[0][0].body;
    expect(body.npm_allowed_scopes).toEqual(["@acme"]);
    expect(body.npm_allow_unscoped).toBe(true);
    expect(body.debian).toEqual({ components: ["main"] });
  });
});

describe("repositoriesApi adaptation of 1.6.0 config (#602)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("exposes has_trusted_gpg_key, apt_*, debian and npm fields from the response", async () => {
    mockGetRepository.mockResolvedValue({
      data: sdkRepo({
        format: "debian",
        has_trusted_gpg_key: true,
        apt_origin: "acme",
        apt_label: "Acme",
        apt_release_version: "12",
        apt_description: "internal",
        debian: {
          distribution_paths: ["bookworm"],
          components: ["main"],
          architectures: ["amd64"],
        },
        npm_allowed_scopes: ["@acme"],
        npm_allowed_name_patterns: ["internal-*"],
        npm_allow_unscoped: false,
      }),
      error: undefined,
    });
    const repo = await repositoriesApi.get("deb-proxy");
    expect(repo.has_trusted_gpg_key).toBe(true);
    expect(repo.apt_origin).toBe("acme");
    expect(repo.apt_label).toBe("Acme");
    expect(repo.apt_release_version).toBe("12");
    expect(repo.apt_description).toBe("internal");
    expect(repo.debian).toEqual({
      distribution_paths: ["bookworm"],
      components: ["main"],
      architectures: ["amd64"],
    });
    expect(repo.npm_allowed_scopes).toEqual(["@acme"]);
    expect(repo.npm_allowed_name_patterns).toEqual(["internal-*"]);
    expect(repo.npm_allow_unscoped).toBe(false);
  });

  it("defaults has_trusted_gpg_key to false and leaves optional config undefined when omitted", async () => {
    mockGetRepository.mockResolvedValue({ data: sdkRepo(), error: undefined });
    const repo = await repositoriesApi.get("maven-local");
    expect(repo.has_trusted_gpg_key).toBe(false);
    expect(repo.apt_origin).toBeUndefined();
    expect(repo.debian).toBeUndefined();
    expect(repo.npm_allowed_scopes).toBeUndefined();
  });

  it("passes through quarantine_enabled and quarantine_duration_minutes from the response", async () => {
    mockGetRepository.mockResolvedValue({
      data: sdkRepo({
        quarantine_enabled: true,
        quarantine_duration_minutes: 10080,
      }),
      error: undefined,
    });
    const repo = await repositoriesApi.get("maven-local");
    expect(repo.quarantine_enabled).toBe(true);
    expect(repo.quarantine_duration_minutes).toBe(10080);
  });

  it("leaves quarantine fields undefined when the backend omits them", async () => {
    mockGetRepository.mockResolvedValue({ data: sdkRepo(), error: undefined });
    const repo = await repositoriesApi.get("maven-local");
    expect(repo.quarantine_enabled).toBeUndefined();
    expect(repo.quarantine_duration_minutes).toBeUndefined();
  });
});

describe("repositoriesApi.updateAgePolicy", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends quarantine_enabled and duration when enabled", async () => {
    mockApiFetch.mockResolvedValue(undefined);
    await repositoriesApi.updateAgePolicy("npm-proxy", { enabled: true, duration_minutes: 120 });
    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/repositories/npm-proxy",
      { method: "PATCH", body: JSON.stringify({ quarantine_enabled: true, quarantine_duration_minutes: 120 }) }
    );
  });

  it("still sends the duration when disabled so it is preserved", async () => {
    mockApiFetch.mockResolvedValue(undefined);
    await repositoriesApi.updateAgePolicy("npm-proxy", { enabled: false, duration_minutes: 60 });
    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/repositories/npm-proxy",
      { method: "PATCH", body: JSON.stringify({ quarantine_enabled: false, quarantine_duration_minutes: 60 }) }
    );
  });

  it("propagates errors from apiFetch", async () => {
    mockApiFetch.mockRejectedValue(new Error("age policy boom"));
    await expect(
      repositoriesApi.updateAgePolicy("npm-proxy", { enabled: true, duration_minutes: 10 })
    ).rejects.toThrow("age policy boom");
  });
});

describe("supportsAgePolicy (#853, backend artifact-keeper#3647)", () => {
  it("allows the hosted types that own their artifact rows", () => {
    expect(supportsAgePolicy("local")).toBe(true);
    expect(supportsAgePolicy("staging")).toBe(true);
  });

  it("refuses the proxying types the backend now rejects", () => {
    expect(supportsAgePolicy("remote")).toBe(false);
    expect(supportsAgePolicy("virtual")).toBe(false);
  });

  // artifact-keeper#4264: backend 1.11.0 accepts the policy on remote; the
  // gate is the /health version, and anything below it stays the 1.10.0 rule.
  it.each([
    ["1.10.0", false],
    ["1.11.0-dev", false],
    [undefined, false],
    [null, false],
    ["1.11.0", true],
    ["1.12.3+abc", true],
  ] as const)("remote on backend %s -> %s", (version, expected) => {
    expect(supportsAgePolicy("remote", version)).toBe(expected);
  });

  it("keeps refusing virtual on every backend version", () => {
    expect(supportsAgePolicy("virtual", "1.10.0")).toBe(false);
    expect(supportsAgePolicy("virtual", "1.11.0")).toBe(false);
    expect(supportsAgePolicy("virtual", "2.0.0")).toBe(false);
  });

  it("allows the hosted types on either side of the gate", () => {
    for (const v of ["1.10.0", "1.11.0", undefined]) {
      expect(supportsAgePolicy("local", v)).toBe(true);
      expect(supportsAgePolicy("staging", v)).toBe(true);
    }
  });
});

describe("repositoriesApi — WASM plugin format_key (#591/#592)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("adapts format_key from the SDK response for plugin-backed repos", async () => {
    mockListRepositories.mockResolvedValue({
      data: {
        items: [sdkRepo({ format: "generic", format_key: "unity" })],
        pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 },
      },
      error: undefined,
    });

    const result = await repositoriesApi.list();
    expect(result.items[0].format).toBe("generic");
    expect(result.items[0].format_key).toBe("unity");
  });

  it("defaults format_key to null when the backend omits it", async () => {
    mockListRepositories.mockResolvedValue({
      data: {
        items: [sdkRepo()],
        pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 },
      },
      error: undefined,
    });

    const result = await repositoriesApi.list();
    expect(result.items[0].format_key).toBeNull();
  });

  it("forwards format_key in the create body for plugin layouts", async () => {
    mockCreateRepository.mockResolvedValue({
      data: sdkRepo({ format: "generic", format_key: "unity" }),
      error: undefined,
    });

    await repositoriesApi.create({
      key: "unity-local",
      name: "Unity Local",
      format: "generic",
      format_key: "unity",
      repo_type: "local",
    });

    const call = mockCreateRepository.mock.calls[0]?.[0] as { body: Record<string, unknown> };
    expect(call.body).toMatchObject({ format: "generic", format_key: "unity" });
  });
});

describe("repositoriesApi — storage_backend (#918, backend artifact-keeper#4018)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("narrows a known storage_backend on get", async () => {
    mockGetRepository.mockResolvedValue({
      data: sdkRepo({ storage_backend: "s3" }),
      error: undefined,
    });
    const repo = await repositoriesApi.get("maven-local");
    expect(repo.storage_backend).toEqual({ known: true, value: "s3" });
  });

  it("carries storage_backend through the list adapter", async () => {
    mockListRepositories.mockResolvedValue({
      data: {
        items: [
          sdkRepo({ storage_backend: "filesystem" }),
          sdkRepo({ id: "r2", key: "az", storage_backend: "azure" }),
        ],
        pagination: { page: 1, per_page: 20, total: 2, total_pages: 1 },
      },
      error: undefined,
    });
    const result = await repositoriesApi.list();
    expect(result.items.map((r) => r.storage_backend)).toEqual([
      { known: true, value: "filesystem" },
      { known: true, value: "azure" },
    ]);
  });

  it("leaves storage_backend undefined when the backend predates #4018", async () => {
    mockGetRepository.mockResolvedValue({ data: sdkRepo(), error: undefined });
    const repo = await repositoriesApi.get("maven-local");
    expect(repo.storage_backend).toBeUndefined();
  });

  it("treats null and empty values as absent", async () => {
    mockGetRepository.mockResolvedValue({
      data: sdkRepo({ storage_backend: null }),
      error: undefined,
    });
    expect((await repositoriesApi.get("a")).storage_backend).toBeUndefined();
    mockGetRepository.mockResolvedValue({
      data: sdkRepo({ storage_backend: "  " }),
      error: undefined,
    });
    expect((await repositoriesApi.get("b")).storage_backend).toBeUndefined();
  });

  it("keeps an unknown value raw instead of throwing or dropping it", async () => {
    mockGetRepository.mockResolvedValue({
      data: sdkRepo({ storage_backend: "minio-legacy" }),
      error: undefined,
    });
    const repo = await repositoriesApi.get("maven-local");
    expect(repo.storage_backend).toEqual({ known: false, value: "minio-legacy" });
  });
});

// ---------------------------------------------------------------------------
// Three-state visibility (backend artifact-keeper#3813)
// ---------------------------------------------------------------------------
//
// Both body builders in `repositories.ts` are explicit allowlists rather than
// spreads, and the generated SDK types do not declare `visibility` yet, so a
// dropped field type-checks cleanly and fails silently: the dialogs would send
// a visibility the client never forwards, and every `internal` repository
// would read back as `private`. These tests pin both directions.
describe("repositoriesApi — three-state visibility (backend artifact-keeper#3813)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("forwards visibility on create", async () => {
    mockCreateRepository.mockResolvedValue({
      data: sdkRepo({ is_public: false, visibility: "internal" }),
      error: undefined,
    });

    const result = await repositoriesApi.create({
      key: "internal-npm",
      name: "Internal NPM",
      format: "npm",
      repo_type: "local",
      visibility: "internal",
    });

    expect(mockCreateRepository).toHaveBeenCalledWith({
      body: expect.objectContaining({ visibility: "internal", is_public: false }),
    });
    expect(result.visibility).toBe("internal");
  });

  it("sends a matching is_public for every visibility state", async () => {
    // A backend without #3813 ignores `visibility` and acts on `is_public`,
    // so the derived boolean is what keeps Public -> Private effective there.
    mockCreateRepository.mockResolvedValue({ data: sdkRepo(), error: undefined });
    mockUpdateRepository.mockResolvedValue({ data: sdkRepo(), error: undefined });
    for (const state of ["public", "internal", "private"] as const) {
      vi.clearAllMocks();
      await repositoriesApi.create({
        key: "k",
        name: "K",
        format: "npm",
        repo_type: "local",
        visibility: state,
      });
      await repositoriesApi.update("k", { visibility: state });
      const expected = { visibility: state, is_public: state === "public" };
      expect(mockCreateRepository.mock.calls[0][0].body).toMatchObject(expected);
      expect(mockUpdateRepository.mock.calls[0][0].body).toMatchObject(expected);
    }
  });

  it("overrides a contradicting caller-supplied is_public", async () => {
    mockUpdateRepository.mockResolvedValue({ data: sdkRepo(), error: undefined });

    await repositoriesApi.update("maven-local", { is_public: true, visibility: "internal" });

    expect(mockUpdateRepository.mock.calls[0][0].body).toMatchObject({
      visibility: "internal",
      is_public: false,
    });
  });

  it("forwards visibility on update", async () => {
    mockUpdateRepository.mockResolvedValue({
      data: sdkRepo({ is_public: false, visibility: "internal" }),
      error: undefined,
    });

    const result = await repositoriesApi.update("maven-local", { visibility: "internal" });

    expect(mockUpdateRepository).toHaveBeenCalledWith({
      path: { key: "maven-local" },
      body: expect.objectContaining({ visibility: "internal", is_public: false }),
    });
    expect(result.visibility).toBe("internal");
  });

  it("omits visibility entirely when the caller did not supply it", async () => {
    // A legacy `is_public`-only caller must keep working: sending
    // `visibility: undefined` alongside `is_public` risks the backend's
    // contradictory-input rejection, so the key is absent, not undefined.
    mockUpdateRepository.mockResolvedValue({ data: sdkRepo(), error: undefined });

    await repositoriesApi.update("maven-local", { is_public: true });

    const body = mockUpdateRepository.mock.calls[0][0].body;
    expect("visibility" in body).toBe(false);
    expect(body.is_public).toBe(true);
  });

  it("adapts each visibility state off the response", async () => {
    for (const state of ["public", "internal", "private"] as const) {
      mockGetRepository.mockResolvedValue({
        data: sdkRepo({ is_public: state === "public", visibility: state }),
        error: undefined,
      });
      const repo = await repositoriesApi.get("maven-local");
      expect(repo.visibility).toBe(state);
    }
  });

  it("leaves visibility undefined for a backend that predates the field", async () => {
    // `resolveVisibility` then falls back to `is_public`, which is the
    // documented degradation — a boolean cannot express `internal`.
    mockGetRepository.mockResolvedValue({ data: sdkRepo(), error: undefined });

    const repo = await repositoriesApi.get("maven-local");

    expect(repo.visibility).toBeUndefined();
    expect(repo.is_public).toBe(true);
  });

  it("does not trust an unrecognised visibility state", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockGetRepository.mockResolvedValue({
      data: sdkRepo({ is_public: false, visibility: "org-only" }),
      error: undefined,
    });

    const repo = await repositoriesApi.get("maven-local");

    expect(repo.visibility).toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("repositoriesApi — member_storage_used_bytes (#958, backend artifact-keeper#4423)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("carries a virtual repository's member bytes", async () => {
    mockGetRepository.mockResolvedValue({
      data: sdkRepo({ repo_type: "virtual", storage_used_bytes: 0, member_storage_used_bytes: 4096 }),
      error: undefined,
    });
    const repo = await repositoriesApi.get("v");
    expect(repo.storage_used_bytes).toBe(0);
    expect(repo.member_storage_used_bytes).toBe(4096);
  });

  it("is null when the backend omits it", async () => {
    mockGetRepository.mockResolvedValue({ data: sdkRepo(), error: undefined });
    expect((await repositoriesApi.get("r")).member_storage_used_bytes).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Upstream mode (#1094, artifact-keeper#5315 / #5406)
// ---------------------------------------------------------------------------

describe("repositoriesApi upstream mode", () => {
  const MODE = {
    repository_key: "npm-remote",
    upstream_mode: "online",
    effective_upstream_mode: "cache_only",
  };
  const apiError = (status: number) => Object.assign(new Error(`API error ${status}: `), { status, body: "" });

  beforeEach(() => vi.clearAllMocks());

  it("reads the stored and effective mode", async () => {
    mockApiFetch.mockResolvedValue(MODE);
    expect(await repositoriesApi.getUpstreamMode("a/b")).toEqual(MODE);
    expect(mockApiFetch).toHaveBeenCalledWith("/api/v1/repositories/a%2Fb/upstream-mode");
  });

  it.each([404, 405, 501])("answers null when the backend has no route (%i)", async (status) => {
    mockApiFetch.mockRejectedValue(apiError(status));
    expect(await repositoriesApi.getUpstreamMode("npm-remote")).toBeNull();
  });

  it("answers null for a body that is not JSON", async () => {
    mockApiFetch.mockRejectedValue(new SyntaxError("Unexpected token <"));
    expect(await repositoriesApi.getUpstreamMode("npm-remote")).toBeNull();
  });

  it("still throws a real failure", async () => {
    mockApiFetch.mockRejectedValue(apiError(500));
    await expect(repositoriesApi.getUpstreamMode("npm-remote")).rejects.toThrow("API error 500");
  });

  it.each([
    [{ upstream_mode: "cache_only" }],
    [{ upstream_mode: "online", effective_upstream_mode: "offline" }],
    [{}],
  ])("answers null for an incomplete body %j", async (body) => {
    mockApiFetch.mockResolvedValue(body);
    expect(await repositoriesApi.getUpstreamMode("npm-remote")).toBeNull();
  });

  it("sets the mode with PUT", async () => {
    mockApiFetch.mockResolvedValue({ ...MODE, upstream_mode: "cache_only" });
    const info = await repositoriesApi.setUpstreamMode("npm-remote", "cache_only");
    expect(info.upstream_mode).toBe("cache_only");
    expect(mockApiFetch).toHaveBeenCalledWith("/api/v1/repositories/npm-remote/upstream-mode", {
      method: "PUT",
      body: JSON.stringify({ upstream_mode: "cache_only" }),
    });
  });

  it("refuses an unconfirmed set", async () => {
    mockApiFetch.mockResolvedValue(undefined);
    await expect(repositoriesApi.setUpstreamMode("npm-remote", "cache_only")).rejects.toThrow(/did not confirm/);
  });

  it("sends upstream_mode on create for a cache-only Remote only", async () => {
    mockCreateRepository.mockResolvedValue({ data: sdkRepo({ repo_type: "remote" }) });
    const base = { key: "k", name: "n", format: "npm" as const };
    await repositoriesApi.create({ ...base, repo_type: "remote", upstream_mode: "cache_only" });
    await repositoriesApi.create({ ...base, repo_type: "remote", upstream_mode: "online" });
    await repositoriesApi.create({ ...base, repo_type: "local", upstream_mode: "cache_only" });
    const bodies = mockCreateRepository.mock.calls.map((c) => c[0].body);
    expect(bodies[0]).toMatchObject({ upstream_mode: "cache_only" });
    expect(bodies[1]).not.toHaveProperty("upstream_mode");
    expect(bodies[2]).not.toHaveProperty("upstream_mode");
  });

  describe("confirmCreatedUpstreamMode", () => {
    it("is applied when the backend stored it on create", async () => {
      mockApiFetch.mockResolvedValueOnce({ ...MODE, upstream_mode: "cache_only" });
      expect(await confirmCreatedUpstreamMode("npm-remote", "cache_only")).toBe("applied");
      expect(mockApiFetch).toHaveBeenCalledTimes(1);
    });

    it("sets it with PUT when create did not take it", async () => {
      mockApiFetch
        .mockResolvedValueOnce({ ...MODE, effective_upstream_mode: "online" })
        .mockResolvedValueOnce({ ...MODE, upstream_mode: "cache_only" });
      expect(await confirmCreatedUpstreamMode("npm-remote", "cache_only")).toBe("applied");
      expect(mockApiFetch).toHaveBeenLastCalledWith(
        "/api/v1/repositories/npm-remote/upstream-mode",
        expect.objectContaining({ method: "PUT" }),
      );
    });

    it("is unsupported on a backend without upstream mode", async () => {
      mockApiFetch.mockRejectedValueOnce(apiError(404));
      expect(await confirmCreatedUpstreamMode("npm-remote", "cache_only")).toBe("unsupported");
      expect(mockApiFetch).toHaveBeenCalledTimes(1);
    });
  });
});
