import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock sdk-client (side-effect import)
vi.mock("@/lib/sdk-client", () => ({
  getActiveInstanceBaseUrl: () => "",
  CSRF_HEADER_NAME: "X-Requested-With",
  CSRF_HEADER_VALUE: "XMLHttpRequest",
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

// Mock SDK functions
const mockGetCurrentUser = vi.fn();
const mockUpdateUser = vi.fn();
const mockListUserTokens = vi.fn();
const mockCreateApiToken = vi.fn();
const mockRevokeApiToken = vi.fn();

vi.mock("@artifact-keeper/sdk", () => ({
  getCurrentUser: (...args: unknown[]) => mockGetCurrentUser(...args),
  updateUser: (...args: unknown[]) => mockUpdateUser(...args),
  listUserTokens: (...args: unknown[]) => mockListUserTokens(...args),
  createApiToken: (...args: unknown[]) => mockCreateApiToken(...args),
  revokeApiToken: (...args: unknown[]) => mockRevokeApiToken(...args),
}));

describe("profileApi", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  // ---- get ----

  it("get returns user data on success", async () => {
    const sdkUser = {
      id: "1",
      username: "admin",
      email: "admin@test.com",
      is_admin: false,
      totp_enabled: false,
    };
    mockGetCurrentUser.mockResolvedValue({ data: sdkUser, error: undefined });

    const { profileApi } = await import("../profile");
    const result = await profileApi.get();

    expect(mockGetCurrentUser).toHaveBeenCalled();
    expect(result).toEqual({
      id: "1",
      username: "admin",
      email: "admin@test.com",
      display_name: undefined,
      is_admin: false,
      is_active: undefined,
      must_change_password: undefined,
      auth_provider: undefined,
      totp_enabled: false,
    });
  });

  it("get throws on SDK error", async () => {
    mockGetCurrentUser.mockResolvedValue({
      data: undefined,
      error: "unauthorized",
    });

    const { profileApi } = await import("../profile");
    await expect(profileApi.get()).rejects.toBe("unauthorized");
  });

  // ---- update (artifact-keeper#7666) ----

  const meRecord = {
    id: "user-1",
    username: "jane",
    email: "jane@test.com",
    display_name: "Jane",
    auth_provider: "local",
    is_admin: false,
  };

  it("update sends only the display name to PATCH /users/me", async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify(meRecord)));

    const { profileApi } = await import("../profile");
    const result = await profileApi.update({ display_name: "Jane" });

    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe("/api/v1/users/me");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ display_name: "Jane" });
    expect(result.display_name).toBe("Jane");
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it("update uses the administrator route on a backend without PATCH /users/me", async () => {
    mockFetch.mockResolvedValue(new Response("", { status: 405 }));
    mockGetCurrentUser.mockResolvedValue({ data: meRecord, error: undefined });
    mockUpdateUser.mockResolvedValue({ data: meRecord, error: undefined });

    const { profileApi } = await import("../profile");
    await profileApi.update({ display_name: "Jane" });

    expect(mockUpdateUser).toHaveBeenCalledWith({
      path: { id: "user-1" },
      body: { display_name: "Jane" },
    });
  });

  it("update passes on a refusal without trying the administrator route", async () => {
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ message: "managed by your identity provider" }), {
        status: 400,
      }),
    );

    const { profileApi } = await import("../profile");
    await expect(profileApi.update({ display_name: "Jane" })).rejects.toMatchObject({
      status: 400,
    });
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it("getAuthProvider reads the caller's own record", async () => {
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ ...meRecord, auth_provider: "oidc" })),
    );

    const { profileApi } = await import("../profile");
    await expect(profileApi.getAuthProvider()).resolves.toBe("oidc");
    expect(mockFetch.mock.calls[0][0]).toBe("/api/v1/users/me");
  });

  // ---- listApiKeys ----

  it("listApiKeys returns items array on success", async () => {
    const mockUser = { id: "user-1" };
    const sdkTokens = {
      items: [
        {
          id: "key-1",
          name: "CI Key",
          token_prefix: "ak_",
          created_at: "2025-01-01",
          scopes: [],
        },
        {
          id: "key-2",
          name: "Deploy Key",
          token_prefix: "ak_",
          created_at: "2025-01-01",
          scopes: [],
        },
      ],
    };
    mockGetCurrentUser.mockResolvedValue({ data: mockUser, error: undefined });
    mockListUserTokens.mockResolvedValue({
      data: sdkTokens,
      error: undefined,
    });

    const { profileApi } = await import("../profile");
    const result = await profileApi.listApiKeys();

    expect(mockGetCurrentUser).toHaveBeenCalled();
    expect(mockListUserTokens).toHaveBeenCalledWith({
      path: { id: "user-1" },
    });
    expect(result).toEqual([
      {
        id: "key-1",
        name: "CI Key",
        key_prefix: "ak_",
        created_at: "2025-01-01",
        scopes: [],
        expires_at: undefined,
        last_used_at: undefined,
      },
      {
        id: "key-2",
        name: "Deploy Key",
        key_prefix: "ak_",
        created_at: "2025-01-01",
        scopes: [],
        expires_at: undefined,
        last_used_at: undefined,
      },
    ]);
  });

  it("listApiKeys returns empty array when data has no items", async () => {
    const mockUser = { id: "user-1" };
    mockGetCurrentUser.mockResolvedValue({ data: mockUser, error: undefined });
    mockListUserTokens.mockResolvedValue({ data: {}, error: undefined });

    const { profileApi } = await import("../profile");
    const result = await profileApi.listApiKeys();

    expect(result).toEqual([]);
  });

  it("listApiKeys throws when data is null (empty body)", async () => {
    const mockUser = { id: "user-1" };
    mockGetCurrentUser.mockResolvedValue({ data: mockUser, error: undefined });
    mockListUserTokens.mockResolvedValue({ data: null, error: undefined });

    const { profileApi } = await import("../profile");
    await expect(profileApi.listApiKeys()).rejects.toThrow(
      /Empty response body for profileApi\.listApiKeys/
    );
  });

  it("listApiKeys throws when getCurrentUser fails", async () => {
    mockGetCurrentUser.mockResolvedValue({
      data: undefined,
      error: "unauthorized",
    });

    const { profileApi } = await import("../profile");
    await expect(profileApi.listApiKeys()).rejects.toBe("unauthorized");
    expect(mockListUserTokens).not.toHaveBeenCalled();
  });

  it("listApiKeys throws when listUserTokens fails", async () => {
    const mockUser = { id: "user-1" };
    mockGetCurrentUser.mockResolvedValue({ data: mockUser, error: undefined });
    mockListUserTokens.mockResolvedValue({
      data: undefined,
      error: "server error",
    });

    const { profileApi } = await import("../profile");
    await expect(profileApi.listApiKeys()).rejects.toBe("server error");
  });

  // ---- createApiKey ----

  it("createApiKey calls SDK and returns response", async () => {
    const mockResponse = { id: "key-1", token: "ak_full_token", name: "CI Key" };
    mockCreateApiToken.mockResolvedValue({
      data: mockResponse,
      error: undefined,
    });

    const { profileApi } = await import("../profile");
    const result = await profileApi.createApiKey({
      name: "CI Key",
      expires_in_days: 90,
      scopes: ["read:artifacts"],
    });

    expect(mockCreateApiToken).toHaveBeenCalledWith({
      body: { name: "CI Key", expires_in_days: 90, scopes: ["read:artifacts"] },
    });
    // A pre-1.10.0 mint carries neither expiry field; both normalize rather
    // than surfacing as undefined on the reveal (#854).
    expect(result).toEqual({
      ...mockResponse,
      expires_at: null,
      policy_applied: false,
    });
  });

  it("createApiKey carries the policy-applied expiry through (#854)", async () => {
    mockCreateApiToken.mockResolvedValue({
      data: {
        id: "key-2",
        name: "CI Key",
        token: "ak_secret",
        expires_at: "2026-12-17T09:30:00Z",
        policy_applied: true,
      },
      error: undefined,
    });

    const { profileApi } = await import("../profile");
    const result = await profileApi.createApiKey({ name: "CI Key" });

    expect(result.expires_at).toBe("2026-12-17T09:30:00Z");
    expect(result.policy_applied).toBe(true);
  });

  it("createApiKey throws on SDK error", async () => {
    mockCreateApiToken.mockResolvedValue({
      data: undefined,
      error: "quota exceeded",
    });

    const { profileApi } = await import("../profile");
    await expect(
      profileApi.createApiKey({ name: "Key" })
    ).rejects.toBe("quota exceeded");
  });

  // ---- deleteApiKey ----

  it("deleteApiKey calls SDK with key id", async () => {
    mockRevokeApiToken.mockResolvedValue({ error: undefined });

    const { profileApi } = await import("../profile");
    await profileApi.deleteApiKey("key-1");

    expect(mockRevokeApiToken).toHaveBeenCalledWith({
      path: { token_id: "key-1" },
    });
  });

  it("deleteApiKey throws on SDK error", async () => {
    mockRevokeApiToken.mockResolvedValue({ error: "not found" });

    const { profileApi } = await import("../profile");
    await expect(profileApi.deleteApiKey("bad-id")).rejects.toBe("not found");
  });

  // ---- listAccessTokens ----

  it("listAccessTokens returns items array on success", async () => {
    const mockUser = { id: "user-1" };
    const sdkTokens = {
      items: [
        {
          id: "tok-1",
          name: "Dev Token",
          token_prefix: "akt_",
          created_at: "2025-01-01",
          scopes: [],
        },
      ],
    };
    mockGetCurrentUser.mockResolvedValue({ data: mockUser, error: undefined });
    mockListUserTokens.mockResolvedValue({
      data: sdkTokens,
      error: undefined,
    });

    const { profileApi } = await import("../profile");
    const result = await profileApi.listAccessTokens();

    expect(mockGetCurrentUser).toHaveBeenCalled();
    expect(mockListUserTokens).toHaveBeenCalledWith({
      path: { id: "user-1" },
    });
    expect(result).toEqual([
      {
        id: "tok-1",
        name: "Dev Token",
        token_prefix: "akt_",
        created_at: "2025-01-01",
        scopes: [],
        expires_at: undefined,
        last_used_at: undefined,
        repo_access_reported: false,
      },
    ]);
  });

  // Backend 1.12.x / 1.13.0 send no restriction field for a personal token
  // (web #1278); artifact-keeper#6943 adds `repo_selector`.
  it("listAccessTokens carries a reported repo_selector through", async () => {
    mockGetCurrentUser.mockResolvedValue({ data: { id: "user-1" }, error: undefined });
    mockListUserTokens.mockResolvedValue({
      data: {
        items: [
          {
            id: "tok-1",
            name: "Scoped",
            token_prefix: "akt_",
            created_at: "2025-01-01",
            scopes: ["read:artifacts"],
            repo_selector: { match_formats: ["maven"] },
          },
          {
            id: "tok-2",
            name: "Unrestricted",
            token_prefix: "akt_",
            created_at: "2025-01-01",
            scopes: ["read:artifacts"],
            repo_selector: null,
          },
        ],
      },
      error: undefined,
    });

    const { profileApi } = await import("../profile");
    const [scoped, open] = await profileApi.listAccessTokens();

    expect(scoped.repo_selector).toEqual({ match_formats: ["maven"] });
    expect(scoped.repo_access_reported).toBe(true);
    expect(open).not.toHaveProperty("repo_selector");
    expect(open.repo_access_reported).toBe(true);
  });

  it("listAccessTokens marks a token without restriction fields as not reported", async () => {
    mockGetCurrentUser.mockResolvedValue({ data: { id: "user-1" }, error: undefined });
    mockListUserTokens.mockResolvedValue({
      data: {
        items: [
          {
            id: "tok-1",
            name: "Old backend",
            token_prefix: "akt_",
            created_at: "2025-01-01",
            scopes: ["read:artifacts"],
          },
        ],
      },
      error: undefined,
    });

    const { profileApi } = await import("../profile");
    const [token] = await profileApi.listAccessTokens();

    expect(token.repo_access_reported).toBe(false);
    expect(token).not.toHaveProperty("repo_selector");
    expect(token).not.toHaveProperty("repository_ids");
  });

  it("listAccessTokens returns empty array when data is empty", async () => {
    const mockUser = { id: "user-1" };
    mockGetCurrentUser.mockResolvedValue({ data: mockUser, error: undefined });
    mockListUserTokens.mockResolvedValue({ data: {}, error: undefined });

    const { profileApi } = await import("../profile");
    const result = await profileApi.listAccessTokens();

    expect(result).toEqual([]);
  });

  it("listAccessTokens throws when getCurrentUser fails", async () => {
    mockGetCurrentUser.mockResolvedValue({
      data: undefined,
      error: "session expired",
    });

    const { profileApi } = await import("../profile");
    await expect(profileApi.listAccessTokens()).rejects.toBe("session expired");
    expect(mockListUserTokens).not.toHaveBeenCalled();
  });

  it("listAccessTokens throws when listUserTokens fails", async () => {
    const mockUser = { id: "user-1" };
    mockGetCurrentUser.mockResolvedValue({ data: mockUser, error: undefined });
    mockListUserTokens.mockResolvedValue({
      data: undefined,
      error: "forbidden",
    });

    const { profileApi } = await import("../profile");
    await expect(profileApi.listAccessTokens()).rejects.toBe("forbidden");
  });

  // ---- createAccessToken ----

  it("createAccessToken calls SDK and returns response", async () => {
    const mockResponse = {
      id: "tok-1",
      token: "akt_full_token",
      name: "Dev Token",
    };
    mockCreateApiToken.mockResolvedValue({
      data: mockResponse,
      error: undefined,
    });

    const { profileApi } = await import("../profile");
    const result = await profileApi.createAccessToken({
      name: "Dev Token",
      expires_in_days: 30,
    });

    expect(mockCreateApiToken).toHaveBeenCalledWith({
      body: { name: "Dev Token", expires_in_days: 30 },
    });
    // A pre-1.10.0 mint carries neither expiry field; both normalize rather
    // than surfacing as undefined on the reveal (#854).
    expect(result).toEqual({
      ...mockResponse,
      expires_at: null,
      policy_applied: false,
    });
  });

  it("createAccessToken carries the policy-applied expiry through (#854)", async () => {
    mockCreateApiToken.mockResolvedValue({
      data: {
        id: "tok-2",
        name: "Dev Token",
        token: "ak_secret",
        expires_at: "2027-01-05T00:00:00Z",
        policy_applied: true,
      },
      error: undefined,
    });

    const { profileApi } = await import("../profile");
    const result = await profileApi.createAccessToken({ name: "Dev Token" });

    expect(result.expires_at).toBe("2027-01-05T00:00:00Z");
    expect(result.policy_applied).toBe(true);
  });

  it("createAccessToken throws on SDK error", async () => {
    mockCreateApiToken.mockResolvedValue({
      data: undefined,
      error: "invalid request",
    });

    const { profileApi } = await import("../profile");
    await expect(
      profileApi.createAccessToken({ name: "Token" })
    ).rejects.toBe("invalid request");
  });

  it("createAccessToken sends only the backend's fields (#902)", async () => {
    const mockResponse = {
      id: "tok-scoped",
      token: "akt_scoped_token",
      name: "Scoped Token",
    };
    mockCreateApiToken.mockResolvedValue({
      data: mockResponse,
      error: undefined,
    });

    const { profileApi } = await import("../profile");
    // A field the type does not have, cast in, must not reach the wire, where
    // `deny_unknown_fields` makes it a 400 (artifact-keeper#4219).
    const result = await profileApi.createAccessToken({
      name: "Scoped Token",
      expires_in_days: 90,
      scopes: ["read:artifacts", "write:artifacts"],
      repository_ids: ["repo-1"],
    } as unknown as Parameters<typeof profileApi.createAccessToken>[0]);

    const { body } = mockCreateApiToken.mock.calls[0][0];
    expect(Object.keys(body).sort()).toEqual(["expires_in_days", "name", "scopes"]);
    expect(body).toEqual({
      name: "Scoped Token",
      expires_in_days: 90,
      scopes: ["read:artifacts", "write:artifacts"],
    });
    expect(result).toEqual({
      ...mockResponse,
      expires_at: null,
      policy_applied: false,
    });
  });

  it("createAccessToken passes repo_selector through when given (backend 1.11.0, #902)", async () => {
    mockCreateApiToken.mockResolvedValue({
      data: { id: "tok-scoped", token: "akt_scoped", name: "Scoped" },
      error: undefined,
    });

    const { profileApi } = await import("../profile");
    await profileApi.createAccessToken({
      name: "Scoped",
      scopes: ["read:artifacts"],
      repo_selector: { match_formats: ["docker"], match_pattern: "prod-*" },
    });

    const { body } = mockCreateApiToken.mock.calls[0][0];
    expect(body).toEqual({
      name: "Scoped",
      expires_in_days: undefined,
      scopes: ["read:artifacts"],
      repo_selector: { match_formats: ["docker"], match_pattern: "prod-*" },
    });
  });

  // ---- deleteAccessToken ----

  it("deleteAccessToken calls SDK with token id", async () => {
    mockRevokeApiToken.mockResolvedValue({ error: undefined });

    const { profileApi } = await import("../profile");
    await profileApi.deleteAccessToken("tok-1");

    expect(mockRevokeApiToken).toHaveBeenCalledWith({
      path: { token_id: "tok-1" },
    });
  });

  it("deleteAccessToken throws on SDK error", async () => {
    mockRevokeApiToken.mockResolvedValue({ error: "not found" });

    const { profileApi } = await import("../profile");
    await expect(
      profileApi.deleteAccessToken("bad-id")
    ).rejects.toBe("not found");
  });
});
