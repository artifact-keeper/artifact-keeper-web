import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Permission } from "@/lib/api/permissions";

const mockList = vi.fn();
const mockCreate = vi.fn();
vi.mock("@/lib/api/permissions", () => ({
  permissionsApi: {
    list: (...args: unknown[]) => mockList(...args),
    create: (...args: unknown[]) => mockCreate(...args),
  },
}));

import {
  DEFAULT_ACCESS_GRANT,
  applyGrants,
  buildGrants,
  grantsByAccount,
  isAccessGrantComplete,
  listServiceAccountGrants,
} from "../service-account-access";

const perm = (over: Partial<Permission>): Permission => ({
  id: "p",
  principal_type: "service_account",
  principal_id: "sa-1",
  target_type: "repository",
  target_id: "r1",
  actions: ["read"],
  created_at: "",
  updated_at: "",
  ...over,
});

beforeEach(() => vi.clearAllMocks());

describe("listServiceAccountGrants", () => {
  it("reads every page of service account rules and of legacy user-typed rules", async () => {
    const pages: Record<string, Permission[][]> = {
      service_account: [[perm({ id: "a" })], [perm({ id: "b" })]],
      // Before backend #2499 a service account was granted through a rule
      // typed `user`; those are still enforced.
      user: [[perm({ id: "legacy", principal_type: "user", principal_id: "sa-1" })]],
    };
    mockList.mockImplementation(
      async ({ principal_type, page }: { principal_type: string; page: number }) => ({
        items: pages[principal_type][page - 1],
        pagination: {
          page,
          per_page: 100,
          total: pages[principal_type].flat().length,
          total_pages: pages[principal_type].length,
        },
      }),
    );

    const all = await listServiceAccountGrants();

    expect(all.map((p) => p.id).sort()).toEqual(["a", "b", "legacy"]);
    expect(mockList).toHaveBeenCalledWith({
      principal_type: "service_account",
      page: 1,
      per_page: 100,
    });
    expect(mockList).toHaveBeenCalledWith({
      principal_type: "service_account",
      page: 2,
      per_page: 100,
    });
    expect(mockList).toHaveBeenCalledWith({ principal_type: "user", page: 1, per_page: 100 });
    expect(mockList).toHaveBeenCalledTimes(3);
    expect(grantsByAccount(all).get("sa-1")?.map((p) => p.id).sort()).toEqual([
      "a",
      "b",
      "legacy",
    ]);
  });
});

describe("grantsByAccount", () => {
  it("groups rules by principal", () => {
    const map = grantsByAccount([
      perm({ id: "a", principal_id: "sa-1" }),
      perm({ id: "b", principal_id: "sa-2" }),
      perm({ id: "c", principal_id: "sa-1" }),
    ]);
    expect(map.get("sa-1")?.map((p) => p.id)).toEqual(["a", "c"]);
    expect(map.get("sa-2")?.map((p) => p.id)).toEqual(["b"]);
  });
});

describe("access grant value", () => {
  it("defaults to read and write, since CI pulls and pushes", () => {
    expect(DEFAULT_ACCESS_GRANT.actions).toEqual(["read", "write"]);
  });

  it("needs a target and at least one action", () => {
    expect(isAccessGrantComplete(DEFAULT_ACCESS_GRANT)).toBe(false);
    const repo = { id: "r1", label: "maven-releases" };
    expect(isAccessGrantComplete({ ...DEFAULT_ACCESS_GRANT, repositories: [repo] })).toBe(true);
    expect(
      isAccessGrantComplete({ ...DEFAULT_ACCESS_GRANT, project: { id: "p1", label: "Team A" } }),
    ).toBe(true);
    expect(isAccessGrantComplete({ repositories: [repo], project: null, actions: [] })).toBe(false);
  });
});

describe("buildGrants", () => {
  it("makes one service_account rule per repository and one for the project", () => {
    const grants = buildGrants("sa-1", {
      repositories: [
        { id: "r1", label: "label-r1" },
        { id: "r2", label: "label-r2" },
      ],
      project: { id: "p1", label: "label-p1" },
      actions: ["read", "write"],
    });
    expect(grants).toEqual([
      {
        label: "label-r1",
        request: {
          principal_type: "service_account",
          principal_id: "sa-1",
          target_type: "repository",
          target_id: "r1",
          actions: ["read", "write"],
        },
      },
      expect.objectContaining({ label: "label-r2" }),
      {
        label: "label-p1",
        request: expect.objectContaining({ target_type: "project", target_id: "p1" }),
      },
    ]);
  });
});

describe("applyGrants", () => {
  it("creates every rule and returns only the ones that failed", async () => {
    mockCreate
      .mockResolvedValueOnce(perm({ id: "ok" }))
      .mockRejectedValueOnce(new Error("Conflict: duplicate permission"));
    const grants = buildGrants("sa-1", {
      repositories: [
        { id: "r1", label: "r1" },
        { id: "r2", label: "r2" },
      ],
      project: null,
      actions: ["read"],
    });

    const failed = await applyGrants(grants);

    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(failed).toHaveLength(1);
    expect(failed[0].label).toBe("r2");
    expect(failed[0].error).toContain("duplicate permission");
  });
});
