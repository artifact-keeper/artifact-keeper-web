import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/sdk-client", () => ({}));

const mockGetSystemStats = vi.fn();
const mockListUsers = vi.fn();
const mockHealthCheck = vi.fn();
const mockListUserTokens = vi.fn();
const mockRevokeUserApiToken = vi.fn();

vi.mock("@artifact-keeper/sdk", () => ({
  getSystemStats: (...args: unknown[]) => mockGetSystemStats(...args),
  listUsers: (...args: unknown[]) => mockListUsers(...args),
  healthCheck: (...args: unknown[]) => mockHealthCheck(...args),
  listUserTokens: (...args: unknown[]) => mockListUserTokens(...args),
  revokeUserApiToken: (...args: unknown[]) => mockRevokeUserApiToken(...args),
}));

describe("adminApi", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("getStats returns typed AdminStats", async () => {
    const stats = {
      total_repositories: 5,
      total_artifacts: 10,
      total_storage_bytes: 1024,
      total_users: 3,
      active_peers: 0,
      pending_sync_tasks: 0,
      total_downloads: 0,
      proxy_artifact_count: 2,
      proxy_storage_bytes: 2048,
    };
    mockGetSystemStats.mockResolvedValue({ data: stats, error: undefined });
    const { adminApi } = await import("../admin");
    const result = await adminApi.getStats();
    expect(result).toEqual({
      total_repositories: 5,
      total_artifacts: 10,
      total_storage_bytes: 1024,
      total_users: 3,
      proxy_artifact_count: 2,
      proxy_storage_bytes: 2048,
      // An older backend reports no quotas.
      quota: null,
    });
  });

  it("getStats reads the instance quotas when the backend reports them", async () => {
    const stats = {
      total_repositories: 1,
      total_artifacts: 1,
      total_storage_bytes: 1,
      total_users: 1,
      storage_quota: {
        enabled: true,
        quota_bytes: 100,
        used_bytes: 82,
        percent: 82,
        warn_percent: 80,
        state: "warning",
      },
      transfer_quota: { enabled: false, quota_bytes: null, used_bytes: 5 },
      max_upload_bytes: 50,
      quota_help_url: "https://example.com/quotas",
    };
    mockGetSystemStats.mockResolvedValue({ data: stats, error: undefined });
    const { adminApi } = await import("../admin");
    const result = await adminApi.getStats();
    expect(result.quota).toEqual({
      storage: { quotaBytes: 100, usedBytes: 82, percent: 82, warnPercent: 80, state: "warning" },
      transfer: null,
      maxUploadBytes: 50,
      helpUrl: "https://example.com/quotas",
    });
  });

  it("getStats defaults proxy_* to 0 on older backends", async () => {
    const stats = {
      total_repositories: 5,
      total_artifacts: 10,
      total_storage_bytes: 1024,
      total_users: 3,
      active_peers: 0,
      pending_sync_tasks: 0,
      total_downloads: 0,
    };
    mockGetSystemStats.mockResolvedValue({ data: stats, error: undefined });
    const { adminApi } = await import("../admin");
    const result = await adminApi.getStats();
    expect(result.proxy_artifact_count).toBe(0);
    expect(result.proxy_storage_bytes).toBe(0);
  });

  it("getStats throws on error", async () => {
    mockGetSystemStats.mockResolvedValue({ data: undefined, error: "fail" });
    const { adminApi } = await import("../admin");
    await expect(adminApi.getStats()).rejects.toBe("fail");
  });

  it("listUsers returns items array", async () => {
    const sdkUser = {
      id: "1",
      username: "admin",
      email: "admin@example.com",
      is_admin: true,
      is_active: true,
      must_change_password: false,
      auth_provider: "local",
      created_at: "2025-01-01",
      display_name: null,
    };
    mockListUsers.mockResolvedValue({
      data: { items: [sdkUser], pagination: {} },
      error: undefined,
    });
    const { adminApi } = await import("../admin");
    const result = await adminApi.listUsers();
    expect(result).toEqual([
      {
        id: "1",
        username: "admin",
        email: "admin@example.com",
        is_admin: true,
        is_active: true,
        must_change_password: false,
        auth_provider: "local",
        display_name: undefined,
      },
    ]);
  });

  it("listUsers passes pagination params through to the SDK query", async () => {
    mockListUsers.mockResolvedValue({ data: { items: [], pagination: {} }, error: undefined });
    const { adminApi } = await import("../admin");
    await adminApi.listUsers({ perPage: 100 });
    expect(mockListUsers).toHaveBeenCalledWith({
      query: { page: undefined, per_page: 100, search: undefined },
    });
  });

  it("listUsers passes search through to the SDK query", async () => {
    mockListUsers.mockResolvedValue({ data: { items: [], pagination: {} }, error: undefined });
    const { adminApi } = await import("../admin");
    await adminApi.listUsers({ search: "alice" });
    expect(mockListUsers).toHaveBeenCalledWith({
      query: { page: undefined, per_page: undefined, search: "alice" },
    });
  });

  it("listUsers throws on error", async () => {
    mockListUsers.mockResolvedValue({ data: undefined, error: "unauthorized" });
    const { adminApi } = await import("../admin");
    await expect(adminApi.listUsers()).rejects.toBe("unauthorized");
  });

  it("listUsersPage returns items and total from the pagination envelope", async () => {
    const sdkUser = {
      id: "1",
      username: "admin",
      email: "admin@example.com",
      is_admin: true,
      is_active: true,
      must_change_password: false,
      auth_provider: "local",
      created_at: "2025-01-01",
      display_name: null,
    };
    mockListUsers.mockResolvedValue({
      data: {
        items: [sdkUser],
        pagination: { page: 2, per_page: 20, total: 41, total_pages: 3 },
      },
      error: undefined,
    });
    const { adminApi } = await import("../admin");
    const result = await adminApi.listUsersPage({ page: 2, perPage: 20 });
    expect(mockListUsers).toHaveBeenCalledWith({
      query: { page: 2, per_page: 20, search: undefined },
    });
    expect(result.total).toBe(41);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].username).toBe("admin");
  });

  it("listUsersPage sends a trimmed search and drops blank search", async () => {
    mockListUsers.mockResolvedValue({
      data: { items: [], pagination: { total: 0 } },
      error: undefined,
    });
    const { adminApi } = await import("../admin");
    await adminApi.listUsersPage({ search: "  bob  " });
    expect(mockListUsers).toHaveBeenLastCalledWith({
      query: { page: undefined, per_page: undefined, search: "bob" },
    });
    await adminApi.listUsersPage({ search: "   " });
    expect(mockListUsers).toHaveBeenLastCalledWith({
      query: { page: undefined, per_page: undefined, search: undefined },
    });
  });

  // #825 / artifact-keeper#3634: service accounts are rows in `users`, so the
  // Users page needs to ask the SERVER for people only -- the listing is
  // paginated, and filtering a page in the browser would leave `total`
  // counting rows that page no longer shows.
  it("listUsersPage forwards is_service_account only when the caller asks", async () => {
    mockListUsers.mockResolvedValue({
      data: { items: [], pagination: { total: 0 } },
      error: undefined,
    });
    const { adminApi } = await import("../admin");

    await adminApi.listUsersPage({ page: 1, perPage: 20, isServiceAccount: false });
    expect(mockListUsers).toHaveBeenLastCalledWith({
      query: {
        page: 1,
        per_page: 20,
        search: undefined,
        is_service_account: false,
      },
    });

    // Omitted means unfiltered: the audit actor filter and the group member
    // picker both want service accounts, so their request must not change.
    await adminApi.listUsersPage({ page: 1, perPage: 20 });
    const lastQuery = mockListUsers.mock.calls.at(-1)![0].query;
    expect("is_service_account" in lastQuery).toBe(false);
  });

  it("listUsersPage sends a sort as sort_by and sort_order (#5844)", async () => {
    mockListUsers.mockResolvedValue({
      data: { items: [], pagination: { total: 0 } },
      error: undefined,
    });
    const { adminApi } = await import("../admin");

    await adminApi.listUsersPage({ page: 2, perPage: 20, sortBy: "auth_provider", sortOrder: "desc" });
    expect(mockListUsers).toHaveBeenLastCalledWith({
      query: {
        page: 2,
        per_page: 20,
        search: undefined,
        sort_by: "auth_provider",
        sort_order: "desc",
      },
    });

    await adminApi.listUsersPage({ page: 1, perPage: 20 });
    const lastQuery = mockListUsers.mock.calls.at(-1)![0].query;
    expect("sort_by" in lastQuery).toBe(false);
    expect("sort_order" in lastQuery).toBe(false);
  });

  it("getHealth returns health response", async () => {
    const health = {
      status: "ok",
      version: "1.0.0",
      demo_mode: false,
      checks: {
        database: { status: "ok" },
        storage: { status: "ok" },
      },
    };
    mockHealthCheck.mockResolvedValue({ data: health, error: undefined });
    const { adminApi } = await import("../admin");
    const result = await adminApi.getHealth();
    expect(result).toEqual({
      status: "ok",
      version: "1.0.0",
      commit: undefined,
      dirty: undefined,
      checks: {
        database: { status: "ok", message: undefined },
        storage: { status: "ok", message: undefined },
        security_scanner: undefined,
        opensearch: undefined,
        meilisearch: undefined,
      },
    });
  });

  it("getHealth maps the 1.2.0 opensearch check onto the search engine fields", async () => {
    const health = {
      status: "ok",
      version: "1.2.0",
      demo_mode: false,
      checks: {
        database: { status: "ok" },
        storage: { status: "ok" },
        // Backend 1.2.0 reports the search engine under `opensearch`.
        opensearch: { status: "healthy", message: "cluster status: green" },
      },
    };
    mockHealthCheck.mockResolvedValue({ data: health, error: undefined });
    const { adminApi } = await import("../admin");
    const result = await adminApi.getHealth();
    expect(result.checks.opensearch).toEqual({
      status: "healthy",
      message: "cluster status: green",
    });
    // The legacy alias is kept populated so older consumers keep rendering.
    expect(result.checks.meilisearch).toEqual({
      status: "healthy",
      message: "cluster status: green",
    });
  });

  it("getHealth falls back to a legacy meilisearch check when opensearch is absent", async () => {
    const health = {
      status: "ok",
      version: "1.1.0",
      demo_mode: false,
      checks: {
        database: { status: "ok" },
        storage: { status: "ok" },
        meilisearch: { status: "healthy" },
      },
    };
    mockHealthCheck.mockResolvedValue({ data: health, error: undefined });
    const { adminApi } = await import("../admin");
    const result = await adminApi.getHealth();
    expect(result.checks.opensearch).toEqual({
      status: "healthy",
      message: undefined,
    });
  });

  it("getHealth throws on error", async () => {
    mockHealthCheck.mockResolvedValue({ data: undefined, error: "down" });
    const { adminApi } = await import("../admin");
    await expect(adminApi.getHealth()).rejects.toBe("down");
  });

  it("getHealth uses the body version on a non-2xx degraded response (#456)", async () => {
    // Backend returns 503 with a full HealthResponse body when a dependency is
    // degraded. The SDK surfaces that body as `error`. The version must still
    // be reported rather than discarded.
    const degraded = {
      status: "degraded",
      version: "1.2.0",
      commit: "abc1234567890",
      dirty: false,
      demo_mode: false,
      checks: {
        database: { status: "ok" },
        storage: { status: "down", message: "disk full" },
      },
    };
    mockHealthCheck.mockResolvedValue({ data: undefined, error: degraded });
    const { adminApi } = await import("../admin");
    const result = await adminApi.getHealth();
    expect(result.version).toBe("1.2.0");
    expect(result.status).toBe("degraded");
    expect(result.checks.storage).toEqual({ status: "down", message: "disk full" });
  });

  // ---- listUserTokens ----

  it("listUserTokens returns items array for a given user", async () => {
    const sdkTokens = [
      {
        id: "tok-1",
        name: "CI Token",
        token_prefix: "ak_",
        created_at: "2025-01-01",
        scopes: [],
      },
      {
        id: "tok-2",
        name: "Deploy Token",
        token_prefix: "ak_",
        created_at: "2025-01-01",
        scopes: [],
      },
    ];
    mockListUserTokens.mockResolvedValue({
      data: { items: sdkTokens },
      error: undefined,
    });
    const { adminApi } = await import("../admin");
    const result = await adminApi.listUserTokens("user-42");
    expect(mockListUserTokens).toHaveBeenCalledWith({
      path: { id: "user-42" },
    });
    expect(result).toEqual([
      {
        id: "tok-1",
        name: "CI Token",
        key_prefix: "ak_",
        created_at: "2025-01-01",
        scopes: [],
        expires_at: undefined,
        last_used_at: undefined,
      },
      {
        id: "tok-2",
        name: "Deploy Token",
        key_prefix: "ak_",
        created_at: "2025-01-01",
        scopes: [],
        expires_at: undefined,
        last_used_at: undefined,
      },
    ]);
  });

  it("listUserTokens returns empty array when data has no items", async () => {
    mockListUserTokens.mockResolvedValue({ data: {}, error: undefined });
    const { adminApi } = await import("../admin");
    const result = await adminApi.listUserTokens("user-42");
    expect(result).toEqual([]);
  });

  it("listUserTokens returns empty array when data is null", async () => {
    mockListUserTokens.mockResolvedValue({ data: null, error: undefined });
    const { adminApi } = await import("../admin");
    const result = await adminApi.listUserTokens("user-42");
    expect(result).toEqual([]);
  });

  it("listUserTokens throws on error", async () => {
    mockListUserTokens.mockResolvedValue({
      data: undefined,
      error: "forbidden",
    });
    const { adminApi } = await import("../admin");
    await expect(adminApi.listUserTokens("user-42")).rejects.toBe("forbidden");
  });

  // ---- revokeUserToken ----

  it("revokeUserToken calls SDK with user id and token id", async () => {
    mockRevokeUserApiToken.mockResolvedValue({ error: undefined });
    const { adminApi } = await import("../admin");
    await adminApi.revokeUserToken("user-42", "tok-1");
    expect(mockRevokeUserApiToken).toHaveBeenCalledWith({
      path: { id: "user-42", token_id: "tok-1" },
    });
  });

  it("revokeUserToken throws on error", async () => {
    mockRevokeUserApiToken.mockResolvedValue({ error: "not found" });
    const { adminApi } = await import("../admin");
    await expect(
      adminApi.revokeUserToken("user-42", "bad-id")
    ).rejects.toBe("not found");
  });
});
