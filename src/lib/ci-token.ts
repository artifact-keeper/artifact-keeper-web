import { serviceAccountsApi } from "@/lib/api/service-accounts";
import type { CreateTokenResponse } from "@/lib/api/service-accounts";
import { permissionsApi } from "@/lib/api/permissions";
import type { Permission, PermissionAction } from "@/lib/api/permissions";
import type { ApiTokenExpiryPolicy } from "@/lib/api/token-policy";
import { EXPIRY_OPTIONS } from "@/lib/constants/token";

/**
 * "Create a CI token for this repository" (artifact-keeper#6944, entry point
 * 2). A service account can only do what it has been granted, so a working
 * CI credential needs three things in this order: the account, a permission
 * rule on the repository, and a token whose scopes and repository limit fit
 * inside that rule. Backend 1.12.x has no single call for this, so the web
 * makes the calls one by one and tracks which ones are done, so a retry
 * resumes at the step that failed instead of creating a second account.
 */

export type CiAccess = "push" | "pull";

/** The grant actions and token scopes each access choice needs. */
export const CI_ACCESS: Record<CiAccess, { actions: PermissionAction[]; scopes: string[] }> = {
  push: { actions: ["read", "write"], scopes: ["read:artifacts", "write:artifacts"] },
  pull: { actions: ["read"], scopes: ["read:artifacts"] },
};

/**
 * The backend stores a service account as `svc-<name>` and allows letters,
 * digits and hyphens, 64 characters in all, so the name itself gets 60.
 */
export const CI_ACCOUNT_NAME_MAX = 60;
const ACCOUNT_NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

/** `ci-<repo-key>`, cut down to what the backend accepts. */
export function suggestCiAccountName(repoKey: string): string {
  const slug = repoKey
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `ci-${slug || "repo"}`.slice(0, CI_ACCOUNT_NAME_MAX).replace(/-+$/, "");
}

/** Null when valid, otherwise the reason. */
export function validateCiAccountName(name: string): string | null {
  if (name.length < 2) return "Use at least 2 characters.";
  if (name.length > CI_ACCOUNT_NAME_MAX) return `Use at most ${CI_ACCOUNT_NAME_MAX} characters.`;
  if (!ACCOUNT_NAME_RE.test(name)) return "Use lowercase letters, digits and hyphens.";
  return null;
}

/** The username the backend gives a service account created with `name`. */
export function ciAccountUsername(name: string): string {
  return `svc-${name}`;
}

// ---------------------------------------------------------------------------
// Grant planning
// ---------------------------------------------------------------------------

export type GrantPlan =
  /** An existing rule already allows every needed action (or admin). */
  | { kind: "covered"; rule: Permission }
  /** A service-account rule exists but allows less; it is left alone. */
  | { kind: "narrower"; rule: Permission }
  | { kind: "create" };

/**
 * Decide what to do about the repository rule. `rules` are the rules on this
 * repository naming the account. Rules typed `user` that name the account
 * still count: they predate `service_account` rules and the backend still
 * honors them.
 *
 * A narrower `service_account` rule is not widened here: the unique key
 * (principal, target) means a second rule cannot be added, and rewriting the
 * existing one through the update endpoint would also reset any conditions
 * on it (an IP range, for example) that this flow cannot see. The admin is
 * sent to the Permissions page instead.
 */
export function planGrant(
  rules: Permission[],
  accountId: string,
  needed: PermissionAction[],
): GrantPlan {
  const own = rules.filter(
    (r) =>
      r.principal_id === accountId &&
      (r.principal_type === "service_account" || r.principal_type === "user"),
  );
  const covering = own.find(
    (r) => r.actions.includes("admin") || needed.every((a) => r.actions.includes(a)),
  );
  if (covering) return { kind: "covered", rule: covering };
  const narrower = own.find((r) => r.principal_type === "service_account");
  if (narrower) return { kind: "narrower", rule: narrower };
  return { kind: "create" };
}

// ---------------------------------------------------------------------------
// Expiry
// ---------------------------------------------------------------------------

export interface ExpiryChoice {
  value: string;
  label: string;
}

export interface ExpiryChoices {
  options: ExpiryChoice[];
  defaultValue: string;
  /** Plain-language summary of the policy, or null when it does not apply. */
  policyNote: string | null;
}

/**
 * The expiry choices the instance token policy allows for a service-account
 * token. The policy only binds service accounts when
 * `apply_to_service_accounts` is set. With no policy (an older backend, or a
 * read that failed) every preset is offered; the backend still has the final
 * word and its refusal names the permitted range.
 */
export function ciExpiryChoices(policy: ApiTokenExpiryPolicy | null | undefined): ExpiryChoices {
  const all: ExpiryChoice[] = EXPIRY_OPTIONS.map((o) => ({ value: o.value, label: o.label }));
  if (!policy || !policy.require_expiration || !policy.apply_to_service_accounts) {
    return { options: all, defaultValue: "90", policyNote: null };
  }
  const { min_days: min, max_days: max, default_days: def } = policy;
  const options = all.filter((o) => {
    const days = Number(o.value);
    return days > 0 && days >= min && days <= max;
  });
  const ensure = (days: number) => {
    if (!options.some((o) => Number(o.value) === days)) {
      options.push({ value: String(days), label: `${days} days` });
      options.sort((a, b) => Number(a.value) - Number(b.value));
    }
  };
  if (def !== null && def >= min && def <= max) ensure(def);
  if (options.length === 0) ensure(max);
  const defaultValue =
    def !== null && options.some((o) => Number(o.value) === def)
      ? String(def)
      : options.some((o) => o.value === "90")
        ? "90"
        : options[options.length - 1].value;
  return {
    options,
    defaultValue,
    policyNote: `This instance requires service account tokens to expire within ${min} to ${max} days.`,
  };
}

// ---------------------------------------------------------------------------
// The flow
// ---------------------------------------------------------------------------

export type CiStepId = "account" | "grant" | "token";
export type CiStepStatus = "pending" | "running" | "done" | "skipped" | "failed";

export interface CiStepState {
  status: CiStepStatus;
  /** Shown under the step: what happened, or why it failed. */
  message?: string;
}

export type CiSteps = Record<CiStepId, CiStepState>;

export const CI_STEP_ORDER: CiStepId[] = ["account", "grant", "token"];

export function initialCiSteps(): CiSteps {
  return {
    account: { status: "pending" },
    grant: { status: "pending" },
    token: { status: "pending" },
  };
}

export interface CiFlowInput {
  repositoryId: string;
  repositoryKey: string;
  access: CiAccess;
  /** Days, or undefined for a token that never expires. */
  expiresInDays?: number;
  account: { mode: "new"; name: string } | { mode: "existing"; id: string; username: string };
}

/** What has been done so far. Kept across retries so nothing is done twice. */
export interface CiFlowProgress {
  accountId?: string;
  accountUsername?: string;
  grantDone?: boolean;
  token?: CreateTokenResponse;
}

export interface CiFlowCallbacks {
  onStep: (id: CiStepId, state: CiStepState) => void;
  onProgress: (progress: CiFlowProgress) => void;
}

/** Thrown for a step that fails for a reason the flow itself detected. */
export class CiStepError extends Error {}

/**
 * Run (or resume) the flow. Steps already recorded in `progress` are not
 * repeated. Resolves with the final progress; on failure the failed step is
 * reported through `onStep` and the promise resolves with the progress made,
 * so the caller can offer a retry from there.
 */
export async function runCiTokenFlow(
  input: CiFlowInput,
  initial: CiFlowProgress,
  { onStep, onProgress }: CiFlowCallbacks,
  errorMessage: (error: unknown, fallback: string) => string,
): Promise<CiFlowProgress> {
  let progress = { ...initial };
  const update = (patch: Partial<CiFlowProgress>) => {
    progress = { ...progress, ...patch };
    onProgress(progress);
  };
  const { actions, scopes } = CI_ACCESS[input.access];

  // 1. Account.
  if (!progress.accountId) {
    if (input.account.mode === "existing") {
      update({ accountId: input.account.id, accountUsername: input.account.username });
      onStep("account", { status: "skipped", message: `Using ${input.account.username}.` });
    } else {
      onStep("account", { status: "running" });
      try {
        const created = await serviceAccountsApi.create({
          name: input.account.name,
          description: `CI token for ${input.repositoryKey}`,
        });
        update({ accountId: created.id, accountUsername: created.username });
        onStep("account", { status: "done", message: `Created ${created.username}.` });
      } catch (error) {
        onStep("account", {
          status: "failed",
          message: errorMessage(error, "The service account could not be created."),
        });
        return progress;
      }
    }
  }
  const accountId = progress.accountId as string;
  const username = progress.accountUsername ?? "";

  // 2. Grant on this repository.
  if (!progress.grantDone) {
    onStep("grant", { status: "running" });
    try {
      const existing = await permissionsApi.list({
        principal_id: accountId,
        target_type: "repository",
        target_id: input.repositoryId,
        per_page: 100,
      });
      const plan = planGrant(existing.items, accountId, actions);
      if (plan.kind === "narrower") {
        throw new CiStepError(
          `${username} already has a rule on this repository that allows only ` +
            `${plan.rule.actions.join(", ") || "nothing"}. Add ${actions.join(" and ")} to that rule ` +
            "on the Permissions page, then retry.",
        );
      }
      if (plan.kind === "covered") {
        update({ grantDone: true });
        onStep("grant", {
          status: "skipped",
          message: `An existing rule already allows ${plan.rule.actions.join(", ")}.`,
        });
      } else {
        await permissionsApi.create({
          principal_type: "service_account",
          principal_id: accountId,
          target_type: "repository",
          target_id: input.repositoryId,
          actions,
        });
        update({ grantDone: true });
        onStep("grant", { status: "done", message: `Granted ${actions.join(" and ")}.` });
      }
    } catch (error) {
      const reason =
        error instanceof CiStepError
          ? error.message
          : errorMessage(error, "The permission rule could not be created.");
      onStep("grant", {
        status: "failed",
        message:
          `${reason} No token was created: without this rule ${username} cannot ` +
          `reach ${input.repositoryKey}.`,
      });
      return progress;
    }
  }

  // 3. Token restricted to this repository.
  if (!progress.token) {
    onStep("token", { status: "running" });
    try {
      const token = await serviceAccountsApi.createToken(accountId, {
        name: `ci-${input.repositoryKey}`,
        scopes,
        expires_in_days: input.expiresInDays,
        repository_ids: [input.repositoryId],
      });
      update({ token });
      onStep("token", { status: "done", message: `Scopes: ${scopes.join(", ")}.` });
    } catch (error) {
      onStep("token", {
        status: "failed",
        message:
          `${errorMessage(error, "The token could not be created.")} ` +
          `${username} and its access to ${input.repositoryKey} are in place; only the token is missing.`,
      });
      return progress;
    }
  }
  return progress;
}
