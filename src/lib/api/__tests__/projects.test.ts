import { describe, it, expect, vi, beforeEach } from "vitest";

const mockApiFetch = vi.fn();
const mockRepoList = vi.fn();
vi.mock("../fetch", async (importOriginal) => {
  const { narrowEnum } = await importOriginal<typeof import("../fetch")>();
  class ApiError extends Error {
    constructor(
      public status: number,
      public body: string,
    ) {
      super(`API error ${status}: ${body}`);
    }
  }
  return { apiFetch: (...args: unknown[]) => mockApiFetch(...args), ApiError, narrowEnum };
});
vi.mock("../repositories", () => ({
  repositoriesApi: { list: (...args: unknown[]) => mockRepoList(...args) },
}));

import { ApiError } from "../fetch";
import {
  projectsApi,
  actionsForRole,
  roleLabelForActions,
  PROJECT_KEY_PATTERN,
} from "../projects";

const wire = (id: string, key: string, extra: object = {}) => ({
  id,
  key,
  name: key.toUpperCase(),
  description: null,
  quota_bytes: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ...extra,
});

describe("projectsApi", () => {
  beforeEach(() => vi.clearAllMocks());

  it("list adapts null description and non-positive quota", async () => {
    mockApiFetch.mockResolvedValue({
      items: [wire("1", "alpha", { quota_bytes: 0 }), wire("2", "beta", { quota_bytes: 1024, description: "d" })],
    });
    const result = await projectsApi.list();
    expect(mockApiFetch).toHaveBeenCalledWith("/api/v1/projects");
    expect(result[0]).toMatchObject({ key: "alpha", description: undefined, quota_bytes: undefined });
    expect(result[1]).toMatchObject({ key: "beta", description: "d", quota_bytes: 1024 });
  });

  it("list falls back to the projects of visible repositories on 403", async () => {
    mockApiFetch.mockImplementation(async (path: string) => {
      if (path === "/api/v1/projects") throw new ApiError(403, "{}");
      if (path === "/api/v1/projects/p-b") return wire("p-b", "beta");
      if (path === "/api/v1/projects/p-a") return wire("p-a", "alpha");
      throw new ApiError(403, "{}");
    });
    mockRepoList.mockResolvedValue({
      items: [
        { project_id: "p-b" },
        { project_id: "p-a" },
        { project_id: "p-a" },
        { project_id: undefined },
        { project_id: "p-member-only" },
      ],
    });
    const result = await projectsApi.list();
    expect(result.map((p) => p.key)).toEqual(["alpha", "beta"]);
  });

  it("list skips the admin-only endpoint for a user who is not a global admin", async () => {
    mockApiFetch.mockImplementation(async (path: string) => {
      if (path === "/api/v1/projects/p-a") return wire("p-a", "alpha");
      throw new ApiError(403, "{}");
    });
    mockRepoList.mockResolvedValue({
      items: [{ project_id: "p-a" }],
      pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 },
    });
    const result = await projectsApi.list({ isGlobalAdmin: false });
    expect(result.map((p) => p.key)).toEqual(["alpha"]);
    expect(mockApiFetch).not.toHaveBeenCalledWith("/api/v1/projects");
  });

  it("list finds projects on every page of repositories, 100 at a time", async () => {
    mockApiFetch.mockImplementation(async (path: string) => {
      const id = path.split("/").pop()!;
      return wire(id, id);
    });
    mockRepoList.mockImplementation(async ({ page }: { page: number }) => ({
      items: [{ project_id: page === 1 ? "p-a" : "p-b" }],
      pagination: { page, per_page: 100, total: 101, total_pages: 2 },
    }));
    const result = await projectsApi.list({ isGlobalAdmin: false });
    expect(result.map((p) => p.key)).toEqual(["p-a", "p-b"]);
    expect(mockRepoList).toHaveBeenCalledWith({ page: 1, per_page: 100 });
    expect(mockRepoList).toHaveBeenCalledWith({ page: 2, per_page: 100 });
  });

  it("list rethrows non-403 errors", async () => {
    mockApiFetch.mockRejectedValue(new ApiError(500, "boom"));
    await expect(projectsApi.list()).rejects.toThrow("boom");
    expect(mockRepoList).not.toHaveBeenCalled();
  });

  it("addMember upserts with POST and the raw actions", async () => {
    mockApiFetch.mockResolvedValue({ principal_type: "user", principal_id: "u1", actions: ["read", "bogus"] });
    const member = await projectsApi.addMember("p1", {
      principal_type: "user",
      principal_id: "u1",
      actions: ["read"],
    });
    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/projects/p1/members",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ principal_type: "user", principal_id: "u1", actions: ["read"] }) }),
    );
    expect(member.actions).toEqual(["read"]);
  });

  it("removeMember sends a DELETE with the principal in the body", async () => {
    mockApiFetch.mockResolvedValue(undefined);
    await projectsApi.removeMember("p1", { principal_type: "group", principal_id: "g1" });
    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/projects/p1/members",
      expect.objectContaining({
        method: "DELETE",
        body: JSON.stringify({ principal_type: "group", principal_id: "g1" }),
      }),
    );
  });
});

describe("projectsApi CRUD", () => {
  beforeEach(() => vi.clearAllMocks());

  it("get encodes the id and adapts the project", async () => {
    mockApiFetch.mockResolvedValue({ id: "a/b", key: "k", name: "N", description: null, quota_bytes: 5, created_at: "c", updated_at: "u" });
    const p = await projectsApi.get("a/b");
    expect(mockApiFetch).toHaveBeenCalledWith("/api/v1/projects/a%2Fb");
    expect(p).toEqual({ id: "a/b", key: "k", name: "N", description: undefined, quota_bytes: 5, created_at: "c", updated_at: "u" });
  });

  it("create POSTs the input as JSON", async () => {
    mockApiFetch.mockResolvedValue({ id: "p1", key: "k", name: "N", quota_bytes: 0, created_at: "c", updated_at: "u" });
    const input = { key: "k", name: "N", description: "d", quota_bytes: 10 };
    const p = await projectsApi.create(input);
    expect(mockApiFetch).toHaveBeenCalledWith("/api/v1/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    expect(p.quota_bytes).toBeUndefined();
  });

  it("update PUTs to the project", async () => {
    mockApiFetch.mockResolvedValue({ id: "p1", key: "k", name: "M", created_at: "c", updated_at: "u" });
    const p = await projectsApi.update("p1", { name: "M", quota_bytes: 0 });
    expect(mockApiFetch).toHaveBeenCalledWith("/api/v1/projects/p1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "M", quota_bytes: 0 }),
    });
    expect(p.name).toBe("M");
  });

  it("delete sends a DELETE", async () => {
    mockApiFetch.mockResolvedValue(undefined);
    await projectsApi.delete("p1");
    expect(mockApiFetch).toHaveBeenCalledWith("/api/v1/projects/p1", { method: "DELETE" });
  });

  it("listMembers adapts unknown principal types and drops unknown actions", async () => {
    mockApiFetch.mockResolvedValue({
      items: [
        { principal_type: "group", principal_id: "g1", actions: ["read", "write"] },
        { principal_type: "robot", principal_id: "x", actions: ["admin", "fly"] },
      ],
    });
    const members = await projectsApi.listMembers("p1");
    expect(mockApiFetch).toHaveBeenCalledWith("/api/v1/projects/p1/members");
    expect(members).toEqual([
      { principal_type: "group", principal_id: "g1", actions: ["read", "write"] },
      { principal_type: "user", principal_id: "x", actions: ["admin"] },
    ]);
  });

  it("listMembers warns about a principal type it does not know", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockApiFetch.mockResolvedValue({
      items: [
        { principal_type: "service_account", principal_id: "s1", actions: ["read"] },
        { principal_type: "robot", principal_id: "x", actions: ["read"] },
      ],
    });
    const members = await projectsApi.listMembers("p1");
    expect(members.map((m) => m.principal_type)).toEqual(["service_account", "user"]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"robot"'));
    warn.mockRestore();
  });
});

describe("project roles", () => {
  it("maps presets to actions and back", () => {
    expect(actionsForRole("developer")).toEqual(["read", "write"]);
    expect(roleLabelForActions(["write", "read"])).toBe("Developer");
    expect(roleLabelForActions(["read", "write", "delete", "admin"])).toBe("Project Admin");
  });

  it("labels an action set no preset matches as Custom", () => {
    expect(roleLabelForActions(["write"])).toBe("Custom");
    expect(roleLabelForActions([])).toBe("Custom");
  });

  it("validates project keys", () => {
    expect(PROJECT_KEY_PATTERN.test("payments")).toBe(true);
    expect(PROJECT_KEY_PATTERN.test("team-1")).toBe(true);
    expect(PROJECT_KEY_PATTERN.test("-bad")).toBe(false);
    expect(PROJECT_KEY_PATTERN.test("Upper")).toBe(false);
    expect(PROJECT_KEY_PATTERN.test("a_b")).toBe(false);
  });
});
