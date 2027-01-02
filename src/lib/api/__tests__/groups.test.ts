import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/sdk-client", () => ({}));

const mockListGroups = vi.fn();
const mockGetGroup = vi.fn();
const mockCreateGroup = vi.fn();
const mockUpdateGroup = vi.fn();
const mockDeleteGroup = vi.fn();
const mockAddMembers = vi.fn();
const mockRemoveMembers = vi.fn();

vi.mock("@artifact-keeper/sdk", () => ({
  listGroups: (...args: unknown[]) => mockListGroups(...args),
  getGroup: (...args: unknown[]) => mockGetGroup(...args),
  createGroup: (...args: unknown[]) => mockCreateGroup(...args),
  updateGroup: (...args: unknown[]) => mockUpdateGroup(...args),
  deleteGroup: (...args: unknown[]) => mockDeleteGroup(...args),
  addMembers: (...args: unknown[]) => mockAddMembers(...args),
  removeMembers: (...args: unknown[]) => mockRemoveMembers(...args),
}));

function sdkGroupFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: "g1",
    name: "devs",
    description: null,
    member_count: 5,
    created_at: "2025-01-01",
    updated_at: "2025-01-01",
    ...overrides,
  };
}

function sdkGroupDetailFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: "g1",
    name: "devs",
    description: null,
    member_count: 2,
    created_at: "2025-01-01",
    updated_at: "2025-01-01",
    members: [
      { user_id: "u1", username: "alice", display_name: null, joined_at: "2025-01-02" },
      { user_id: "u2", username: "bob", display_name: "Bob", joined_at: "2025-01-03" },
    ],
    members_total: 2,
    ...overrides,
  };
}

function adaptedGroupFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: "g1",
    name: "devs",
    description: undefined,
    auto_join: false,
    member_count: 5,
    is_external: false,
    external_source: null,
    created_at: "2025-01-01",
    updated_at: "2025-01-01",
    ...overrides,
  };
}

describe("groupsApi", () => {
  beforeEach(() => vi.clearAllMocks());

  it("list returns paginated groups", async () => {
    const data = { items: [sdkGroupFixture()], pagination: { total: 1 } };
    mockListGroups.mockResolvedValue({ data, error: undefined });
    const { groupsApi } = await import("../groups");
    expect(await groupsApi.list()).toEqual({
      items: [adaptedGroupFixture()],
      pagination: { total: 1 },
    });
  });

  it("list throws on error", async () => {
    mockListGroups.mockResolvedValue({ data: undefined, error: "fail" });
    const { groupsApi } = await import("../groups");
    await expect(groupsApi.list()).rejects.toBe("fail");
  });

  it("get returns a single group", async () => {
    mockGetGroup.mockResolvedValue({ data: sdkGroupFixture(), error: undefined });
    const { groupsApi } = await import("../groups");
    expect(await groupsApi.get("g1")).toEqual(adaptedGroupFixture());
  });

  it("get throws on error", async () => {
    mockGetGroup.mockResolvedValue({ data: undefined, error: "not found" });
    const { groupsApi } = await import("../groups");
    await expect(groupsApi.get("g1")).rejects.toBe("not found");
  });

  it("getDetail loads every page of members (#1405)", async () => {
    const all = Array.from({ length: 205 }, (_, i) => ({
      user_id: `u${i}`,
      username: `user${i}`,
      display_name: null,
      joined_at: "2025-01-02",
    }));
    mockGetGroup.mockReset();
    mockGetGroup.mockImplementation(async ({ query }) => ({
      data: {
        ...sdkGroupDetailFixture(),
        members: all.slice(query.member_offset, query.member_offset + query.member_limit),
      },
      error: undefined,
    }));
    const { groupsApi } = await import("../groups");
    const result = await groupsApi.getDetail("g1");
    expect(result.members.map((m) => m.user_id)).toEqual(all.map((m) => m.user_id));
    expect(mockGetGroup).toHaveBeenCalledTimes(2);
  });

  it("getDetail returns group with members", async () => {
    mockGetGroup.mockResolvedValue({ data: sdkGroupDetailFixture(), error: undefined });
    const { groupsApi } = await import("../groups");
    const result = await groupsApi.getDetail("g1");
    expect(result.members).toHaveLength(2);
    expect(result.members[0]).toEqual({
      user_id: "u1",
      username: "alice",
      display_name: undefined,
      joined_at: "2025-01-02",
    });
    expect(result.members[1]).toEqual({
      user_id: "u2",
      username: "bob",
      display_name: "Bob",
      joined_at: "2025-01-03",
    });
  });

  it("getDetail throws on error", async () => {
    mockGetGroup.mockResolvedValue({ data: undefined, error: "not found" });
    const { groupsApi } = await import("../groups");
    await expect(groupsApi.getDetail("g1")).rejects.toBe("not found");
  });

  it("derives is_external / external_source from the SDK external_source field", async () => {
    mockListGroups.mockResolvedValue({
      data: {
        items: [
          sdkGroupFixture({ id: "oidc", external_source: "oidc" }),
          sdkGroupFixture({ id: "saml", external_source: "saml" }),
          sdkGroupFixture({ id: "ldap", external_source: "ldap" }),
          sdkGroupFixture({ id: "local", external_source: null }),
        ],
        pagination: { total: 4 },
      },
      error: undefined,
    });
    const { groupsApi } = await import("../groups");
    const { items } = await groupsApi.list();
    expect(items.map((g) => g.is_external)).toEqual([true, true, true, false]);
    expect(items.map((g) => g.external_source)).toEqual(["oidc", "saml", "ldap", null]);
  });

  it("create returns created group", async () => {
    // CreatedGroupRow shape, no member_count.
    mockCreateGroup.mockResolvedValue({
      data: { id: "g2", name: "ops", description: null, created_at: "x", updated_at: "x" },
      error: undefined,
    });
    const { groupsApi } = await import("../groups");
    expect(await groupsApi.create({ name: "ops" } as any)).toEqual({
      id: "g2",
      name: "ops",
      description: undefined,
      auto_join: false,
      member_count: 0,
      is_external: false,
      external_source: null,
      created_at: "x",
      updated_at: "x",
    });
  });

  it("create throws on error", async () => {
    mockCreateGroup.mockResolvedValue({ data: undefined, error: "dup" });
    const { groupsApi } = await import("../groups");
    await expect(groupsApi.create({ name: "ops" } as any)).rejects.toBe("dup");
  });

  it("update resends name with the PUT body (backend requires it)", async () => {
    mockUpdateGroup.mockResolvedValue({
      data: sdkGroupFixture({ name: "devs-updated" }),
      error: undefined,
    });
    const { groupsApi } = await import("../groups");
    expect(
      await groupsApi.update("g1", { name: "devs", description: "new desc" })
    ).toEqual(adaptedGroupFixture({ name: "devs-updated" }));
    expect(mockUpdateGroup).toHaveBeenCalledWith({
      path: { id: "g1" },
      body: { name: "devs", description: "new desc" },
    });
  });

  it("update throws on error", async () => {
    mockUpdateGroup.mockResolvedValue({ data: undefined, error: "fail" });
    const { groupsApi } = await import("../groups");
    await expect(groupsApi.update("g1", {} as any)).rejects.toBe("fail");
  });

  it("delete calls SDK", async () => {
    mockDeleteGroup.mockResolvedValue({ error: undefined });
    const { groupsApi } = await import("../groups");
    await groupsApi.delete("g1");
    expect(mockDeleteGroup).toHaveBeenCalled();
  });

  it("delete throws on error", async () => {
    mockDeleteGroup.mockResolvedValue({ error: "fail" });
    const { groupsApi } = await import("../groups");
    await expect(groupsApi.delete("g1")).rejects.toBe("fail");
  });

  it("addMembers calls SDK with user IDs", async () => {
    mockAddMembers.mockResolvedValue({ error: undefined });
    const { groupsApi } = await import("../groups");
    await groupsApi.addMembers("g1", ["u1", "u2"]);
    expect(mockAddMembers).toHaveBeenCalledWith(
      expect.objectContaining({
        path: { id: "g1" },
        body: { user_ids: ["u1", "u2"] },
      })
    );
  });

  it("addMembers throws on error", async () => {
    mockAddMembers.mockResolvedValue({ error: "fail" });
    const { groupsApi } = await import("../groups");
    await expect(groupsApi.addMembers("g1", ["u1"])).rejects.toBe("fail");
  });

  it("removeMembers calls SDK with user IDs", async () => {
    mockRemoveMembers.mockResolvedValue({ error: undefined });
    const { groupsApi } = await import("../groups");
    await groupsApi.removeMembers("g1", ["u1"]);
    expect(mockRemoveMembers).toHaveBeenCalled();
  });

  it("removeMembers throws on error", async () => {
    mockRemoveMembers.mockResolvedValue({ error: "fail" });
    const { groupsApi } = await import("../groups");
    await expect(groupsApi.removeMembers("g1", ["u1"])).rejects.toBe("fail");
  });
});
