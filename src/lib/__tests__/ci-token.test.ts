import { describe, it, expect, vi, beforeEach } from "vitest";

const sa = vi.hoisted(() => ({ create: vi.fn(), createToken: vi.fn() }));
const perms = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), update: vi.fn() }));

vi.mock("@/lib/api/service-accounts", () => ({ serviceAccountsApi: sa }));
vi.mock("@/lib/api/permissions", () => ({ permissionsApi: perms }));

import {
  ciExpiryChoices,
  planGrant,
  runCiTokenFlow,
  suggestCiAccountName,
  validateCiAccountName,
  type CiFlowInput,
  type CiStepId,
  type CiStepState,
} from "@/lib/ci-token";
import type { Permission } from "@/lib/api/permissions";

function rule(overrides: Partial<Permission>): Permission {
  return {
    id: "rule-1",
    principal_type: "service_account",
    principal_id: "sa-1",
    target_type: "repository",
    target_id: "repo-1",
    actions: ["read"],
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("suggestCiAccountName", () => {
  it("prefixes ci- and keeps a valid key as is", () => {
    expect(suggestCiAccountName("libs-release")).toBe("ci-libs-release");
  });

  it("turns characters the backend refuses into hyphens", () => {
    expect(suggestCiAccountName("My_Repo.v2")).toBe("ci-my-repo-v2");
  });

  it("fits the backend's 64-character username with the svc- prefix", () => {
    const name = suggestCiAccountName("a".repeat(100));
    expect(name.length).toBeLessThanOrEqual(60);
    expect(validateCiAccountName(name)).toBeNull();
  });
});

describe("validateCiAccountName", () => {
  it("refuses uppercase, underscores and a leading hyphen", () => {
    expect(validateCiAccountName("CI-repo")).not.toBeNull();
    expect(validateCiAccountName("ci_repo")).not.toBeNull();
    expect(validateCiAccountName("-ci")).not.toBeNull();
    expect(validateCiAccountName("c")).not.toBeNull();
    expect(validateCiAccountName("ci-repo")).toBeNull();
  });
});

describe("planGrant", () => {
  it("creates a rule when the account has none on the repository", () => {
    expect(planGrant([], "sa-1", ["read", "write"])).toEqual({ kind: "create" });
  });

  it("skips when an existing rule allows every needed action", () => {
    const r = rule({ actions: ["read", "write", "delete"] });
    expect(planGrant([r], "sa-1", ["read", "write"])).toEqual({ kind: "covered", rule: r });
  });

  it("treats an admin rule as covering everything", () => {
    const r = rule({ actions: ["admin"] });
    expect(planGrant([r], "sa-1", ["read", "write"]).kind).toBe("covered");
  });

  it("counts a legacy user-typed rule naming the account", () => {
    const r = rule({ principal_type: "user", actions: ["read", "write"] });
    expect(planGrant([r], "sa-1", ["read", "write"]).kind).toBe("covered");
  });

  it("reports a narrower service-account rule instead of rewriting it", () => {
    const r = rule({ actions: ["read"] });
    expect(planGrant([r], "sa-1", ["read", "write"])).toEqual({ kind: "narrower", rule: r });
  });

  it("creates alongside a narrower legacy user-typed rule", () => {
    const r = rule({ principal_type: "user", actions: ["read"] });
    expect(planGrant([r], "sa-1", ["read", "write"])).toEqual({ kind: "create" });
  });

  it("ignores rules for other principals", () => {
    const r = rule({ principal_id: "someone-else", actions: ["admin"] });
    expect(planGrant([r], "sa-1", ["read"])).toEqual({ kind: "create" });
  });
});

describe("ciExpiryChoices", () => {
  it("offers every preset, Never included, without a policy", () => {
    const c = ciExpiryChoices(undefined);
    expect(c.options.map((o) => o.value)).toContain("0");
    expect(c.defaultValue).toBe("90");
    expect(c.policyNote).toBeNull();
  });

  it("ignores a policy that does not apply to service accounts", () => {
    const c = ciExpiryChoices({
      require_expiration: true,
      min_days: 1,
      max_days: 30,
      default_days: 7,
      apply_to_service_accounts: false,
    });
    expect(c.options.map((o) => o.value)).toContain("0");
    expect(c.policyNote).toBeNull();
  });

  it("limits the choices to the policy range and uses its default", () => {
    const c = ciExpiryChoices({
      require_expiration: true,
      min_days: 30,
      max_days: 90,
      default_days: 45,
      apply_to_service_accounts: true,
    });
    expect(c.options.map((o) => o.value)).toEqual(["30", "45", "60", "90"]);
    expect(c.defaultValue).toBe("45");
    expect(c.policyNote).toMatch(/30 to 90 days/);
  });

  it("offers the maximum when no preset fits the range", () => {
    const c = ciExpiryChoices({
      require_expiration: true,
      min_days: 1,
      max_days: 7,
      default_days: null,
      apply_to_service_accounts: true,
    });
    expect(c.options.map((o) => o.value)).toEqual(["7"]);
    expect(c.defaultValue).toBe("7");
  });
});

describe("runCiTokenFlow", () => {
  const input: CiFlowInput = {
    repositoryId: "repo-1",
    repositoryKey: "libs",
    access: "push",
    expiresInDays: 90,
    account: { mode: "new", name: "ci-libs" },
  };
  const errorMessage = (_e: unknown, fallback: string) => fallback;

  let steps: Record<string, CiStepState>;
  const callbacks = {
    onStep: (id: CiStepId, state: CiStepState) => {
      steps[id] = state;
    },
    onProgress: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    steps = {};
    sa.create.mockResolvedValue({ id: "sa-1", username: "svc-ci-libs" });
    perms.list.mockResolvedValue({ items: [], pagination: {} });
    perms.create.mockResolvedValue(rule({ actions: ["read", "write"] }));
    sa.createToken.mockResolvedValue({
      id: "tok-1",
      token: "abcd1234_secret",
      name: "ci-libs",
      expires_at: null,
      policy_applied: false,
    });
  });

  it("creates the account, the rule and a repository-restricted token, in that order", async () => {
    const result = await runCiTokenFlow(input, {}, callbacks, errorMessage);

    expect(sa.create).toHaveBeenCalledWith(expect.objectContaining({ name: "ci-libs" }));
    expect(perms.list).toHaveBeenCalledWith(
      expect.objectContaining({ principal_id: "sa-1", target_type: "repository", target_id: "repo-1" }),
    );
    expect(perms.create).toHaveBeenCalledWith({
      principal_type: "service_account",
      principal_id: "sa-1",
      target_type: "repository",
      target_id: "repo-1",
      actions: ["read", "write"],
    });
    expect(sa.createToken).toHaveBeenCalledWith("sa-1", {
      name: "ci-libs",
      scopes: ["read:artifacts", "write:artifacts"],
      expires_in_days: 90,
      repository_ids: ["repo-1"],
    });
    expect(result.token?.token).toBe("abcd1234_secret");
    expect(steps.account.status).toBe("done");
    expect(steps.grant.status).toBe("done");
    expect(steps.token.status).toBe("done");

    const order = [sa.create, perms.create, sa.createToken].map(
      (m) => m.mock.invocationCallOrder[0],
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("asks for read only on a pull-only token", async () => {
    await runCiTokenFlow({ ...input, access: "pull" }, {}, callbacks, errorMessage);
    expect(perms.create).toHaveBeenCalledWith(expect.objectContaining({ actions: ["read"] }));
    expect(sa.createToken).toHaveBeenCalledWith(
      "sa-1",
      expect.objectContaining({ scopes: ["read:artifacts"] }),
    );
  });

  it("uses an existing account without creating one, and skips a covering rule", async () => {
    perms.list.mockResolvedValue({ items: [rule({ actions: ["admin"] })], pagination: {} });
    await runCiTokenFlow(
      { ...input, account: { mode: "existing", id: "sa-1", username: "svc-build" } },
      {},
      callbacks,
      errorMessage,
    );
    expect(sa.create).not.toHaveBeenCalled();
    expect(perms.create).not.toHaveBeenCalled();
    expect(steps.account.status).toBe("skipped");
    expect(steps.grant.status).toBe("skipped");
    expect(sa.createToken).toHaveBeenCalled();
  });

  it("stops before the token when the rule cannot be written, and says why", async () => {
    perms.create.mockRejectedValue(new Error("boom"));
    const result = await runCiTokenFlow(input, {}, callbacks, errorMessage);
    expect(sa.createToken).not.toHaveBeenCalled();
    expect(steps.grant.status).toBe("failed");
    expect(steps.grant.message).toMatch(/No token was created/);
    expect(result).toEqual({ accountId: "sa-1", accountUsername: "svc-ci-libs" });
  });

  it("refuses to mint over a narrower rule and points at the Permissions page", async () => {
    perms.list.mockResolvedValue({ items: [rule({ actions: ["read"] })], pagination: {} });
    await runCiTokenFlow(input, {}, callbacks, errorMessage);
    expect(perms.create).not.toHaveBeenCalled();
    expect(perms.update).not.toHaveBeenCalled();
    expect(sa.createToken).not.toHaveBeenCalled();
    expect(steps.grant.message).toMatch(/Permissions page/);
  });

  it("resumes at the failed step on retry without creating a second account", async () => {
    perms.create.mockRejectedValueOnce(new Error("boom"));
    const first = await runCiTokenFlow(input, {}, callbacks, errorMessage);
    const second = await runCiTokenFlow(input, first, callbacks, errorMessage);
    expect(sa.create).toHaveBeenCalledTimes(1);
    expect(perms.create).toHaveBeenCalledTimes(2);
    expect(second.token?.id).toBe("tok-1");
  });

  it("reports a failed mint as the only missing piece", async () => {
    sa.createToken.mockRejectedValueOnce(new Error("boom"));
    const first = await runCiTokenFlow(input, {}, callbacks, errorMessage);
    expect(steps.token.status).toBe("failed");
    expect(steps.token.message).toMatch(/only the token is missing/);
    expect(first.grantDone).toBe(true);

    await runCiTokenFlow(input, first, callbacks, errorMessage);
    expect(perms.list).toHaveBeenCalledTimes(1);
    expect(sa.createToken).toHaveBeenCalledTimes(2);
  });

  it("stops at the account step when it cannot be created", async () => {
    sa.create.mockRejectedValue(new Error("taken"));
    const result = await runCiTokenFlow(input, {}, callbacks, errorMessage);
    expect(steps.account.status).toBe("failed");
    expect(perms.list).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });
});
