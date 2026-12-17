"use client";

import { useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { toast } from "sonner";

import type { Permission } from "@/lib/api/permissions";
import type { Project } from "@/lib/api/projects";
import type { ServiceAccount } from "@/lib/api/service-accounts";
import {
  DEFAULT_ACCESS_GRANT,
  SERVICE_ACCOUNT_GRANTS_KEY,
  applyGrants,
  buildGrants,
  isAccessGrantComplete,
  type AccessGrantValue,
  type FailedGrant,
} from "@/lib/service-account-access";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AccessGrantForm } from "./access-grant-form";

export const ACCESS_MODEL_COPY =
  "A service account can only do what it has been granted. Token scopes and repository limits narrow that further; they never add access.";

const TARGET_LABELS: Record<Permission["target_type"], string> = {
  repository: "Repository",
  project: "Project",
  group: "Group",
  artifact: "Artifact",
};

/** Link to the Permissions page, filtered to this account (#6944). */
export function manageAccessHref(account: Pick<ServiceAccount, "id">): string {
  return `/permissions?service_account=${encodeURIComponent(account.id)}`;
}

/** Short summary for the account list, e.g. "2 repositories, 1 project". */
export function summarizeGrants(grants: readonly Permission[]): string {
  const counts = new Map<string, number>();
  for (const g of grants) counts.set(g.target_type, (counts.get(g.target_type) ?? 0) + 1);
  return [...counts.entries()]
    .map(([type, n]) => {
      const noun = TARGET_LABELS[type as Permission["target_type"]]?.toLowerCase() ?? type;
      const plural = noun === "repository" ? "repositories" : `${noun}s`;
      return `${n} ${n === 1 ? noun : plural}`;
    })
    .join(", ");
}

export function NoAccessBadge() {
  return (
    <Badge variant="destructive" className="text-xs">
      No access
    </Badge>
  );
}

interface GrantFailuresProps {
  failed: readonly FailedGrant[];
  retrying: boolean;
  onRetry: () => void;
  /** Lead line, e.g. that the account itself was created. */
  title?: string;
}

/** The grants that did not save, with their errors and a retry. */
export function GrantFailures({ failed, retrying, onRetry, title }: GrantFailuresProps) {
  return (
    <Alert variant="destructive">
      <AlertTitle>{title ?? "Some access was not granted"}</AlertTitle>
      <AlertDescription>
        <ul className="list-disc space-y-1 pl-4">
          {failed.map((f) => (
            <li key={`${f.request.target_type}-${f.request.target_id}`}>
              <span className="font-medium">{f.label}</span>: {f.error}
            </li>
          ))}
        </ul>
        <Button type="button" size="sm" variant="outline" className="mt-2" disabled={retrying} onClick={onRetry}>
          {retrying ? "Retrying..." : "Retry"}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

interface AccountAccessProps {
  account: ServiceAccount;
  grants: readonly Permission[];
  loading: boolean;
  /** The rules could not be read; say so instead of "No access". */
  error?: boolean;
  projects?: readonly Project[];
  /** Open with the grant form showing (the list's "Add access"). */
  initialAdding?: boolean;
}

/** What the account can reach, next to its tokens, with "Add access" inline. */
export function AccountAccess({
  account,
  grants,
  loading,
  error = false,
  projects,
  initialAdding = false,
}: AccountAccessProps) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(initialAdding);
  const [value, setValue] = useState<AccessGrantValue>(DEFAULT_ACCESS_GRANT);
  const [failed, setFailed] = useState<FailedGrant[]>([]);
  const [pending, setPending] = useState(false);

  const run = async (toApply: Parameters<typeof applyGrants>[0]) => {
    setPending(true);
    try {
      const stillFailed = await applyGrants(toApply);
      setFailed(stillFailed);
      if (stillFailed.length < toApply.length) {
        queryClient.invalidateQueries({ queryKey: SERVICE_ACCOUNT_GRANTS_KEY });
      }
      if (stillFailed.length === 0) {
        toast.success("Access granted");
        setAdding(false);
        setValue(DEFAULT_ACCESS_GRANT);
      } else {
        // Keep only what failed in the form, so submitting it again does not
        // resend the rules that were created (the backend refuses a duplicate).
        const failedIds = new Set(stillFailed.map((f) => f.request.target_id));
        setValue((v) => ({
          ...v,
          repositories: v.repositories.filter((r) => failedIds.has(r.id)),
          project: v.project && failedIds.has(v.project.id) ? v.project : null,
        }));
      }
    } finally {
      setPending(false);
    }
  };

  const granted = new Set(grants.map((g) => g.target_id));

  return (
    <section className="space-y-3 rounded-md border p-4" aria-label="Access">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-medium">Access</h3>
          {!loading && !error && grants.length === 0 && <NoAccessBadge />}
        </div>
        <div className="flex items-center gap-2">
          <Button asChild size="sm" variant="ghost">
            <Link href={manageAccessHref(account)}>Manage access</Link>
          </Button>
          {!adding && (
            <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
              <Plus className="size-4" />
              Add access
            </Button>
          )}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{ACCESS_MODEL_COPY}</p>

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading access...</p>
      ) : error ? (
        <p className="text-sm text-muted-foreground">Could not load this account&apos;s access.</p>
      ) : grants.length === 0 ? (
        <p className="text-sm">
          This account has no grants, so its tokens are refused everywhere until it is granted access.
        </p>
      ) : (
        <ul className="space-y-1">
          {grants.map((g) => (
            <li key={g.id} className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant="outline" className="text-xs">
                {TARGET_LABELS[g.target_type]}
              </Badge>
              <span className="font-medium">{g.target_name ?? g.target_id}</span>
              {g.actions.map((a) => (
                <Badge key={a} variant="secondary" className="text-xs">
                  {a}
                </Badge>
              ))}
            </li>
          ))}
        </ul>
      )}

      {adding && (
        <form
          className="space-y-3 border-t pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(buildGrants(account.id, value));
          }}
        >
          <AccessGrantForm
            value={value}
            onChange={setValue}
            projects={projects}
            grantedTargetIds={granted}
            idPrefix={`grant-${account.id}`}
          />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setAdding(false);
                setValue(DEFAULT_ACCESS_GRANT);
                setFailed([]);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={pending || !isAccessGrantComplete(value)}>
              {pending ? "Granting..." : "Grant access"}
            </Button>
          </div>
        </form>
      )}

      {failed.length > 0 && (
        <GrantFailures failed={failed} retrying={pending} onRetry={() => void run(failed)} />
      )}
    </section>
  );
}
