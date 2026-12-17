"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  CircleDashed,
  Info,
  KeyRound,
  Loader2,
  XCircle,
} from "lucide-react";

import type { Repository } from "@/types";
import { serviceAccountsApi } from "@/lib/api/service-accounts";
import { tokenPolicyApi, TOKEN_POLICY_QUERY_KEY } from "@/lib/api/token-policy";
import { getTokenScopeAnalysis, type TokenScopeAnalysis } from "@/lib/api/service-account-scope";
import { apiErrorMessage } from "@/lib/api/fetch";
import { toUserMessage } from "@/lib/error-utils";
import { QUERY_KEYS } from "@/lib/query-keys";
import {
  CI_ACCESS,
  CI_STEP_ORDER,
  ciAccountUsername,
  ciExpiryChoices,
  initialCiSteps,
  runCiTokenFlow,
  suggestCiAccountName,
  validateCiAccountName,
  type CiAccess,
  type CiFlowProgress,
  type CiStepId,
  type CiSteps,
} from "@/lib/ci-token";
import { buildCiTokenSnippets } from "@/components/setup/ci-token-snippets";
import { StepsList } from "@/components/setup/repo-setup-guide";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CopyButton } from "@/components/common/copy-button";

/** The access model, stated wherever a CI token is made (artifact-keeper#6944). */
export const CI_ACCESS_MODEL =
  "A service account can only do what it has been granted. Token scopes and repository limits narrow that further; they never add access.";

const STEP_LABELS: Record<CiStepId, string> = {
  account: "Service account",
  grant: "Permission rule on this repository",
  token: "Token restricted to this repository",
};

/**
 * Entry point on the repository page: a short explanation and the button that
 * opens the flow. Instance admins only for now: whether a repository admin
 * may create a repository-scoped service account is still open in
 * artifact-keeper#6944, and every call the flow makes is admin-only on the
 * backend today.
 */
export function CiTokenCard({ repository }: { repository: Repository }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg border p-4 space-y-2" data-testid="ci-token-card">
      <h3 className="text-sm font-semibold flex items-center gap-2">
        <KeyRound className="size-4" />
        CI token
      </h3>
      <p className="text-sm text-muted-foreground">
        Create a service account that can reach this repository, grant it access and mint a
        token restricted to it, in one step. {CI_ACCESS_MODEL}
      </p>
      <Button size="sm" onClick={() => setOpen(true)}>
        Create a CI token for this repository
      </Button>
      {open && <CiTokenDialog repository={repository} onClose={() => setOpen(false)} />}
    </div>
  );
}

type Phase = "form" | "running" | "result";

export function CiTokenDialog({
  repository,
  onClose,
}: {
  repository: Repository;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const suggested = suggestCiAccountName(repository.key);

  const [accountMode, setAccountMode] = useState<"new" | "existing">("new");
  const [newName, setNewName] = useState(suggested);
  const [existingId, setExistingId] = useState("");
  // A remote repository is read through; pushing to it is not a thing.
  const [access, setAccess] = useState<CiAccess>(
    repository.repo_type === "remote" ? "pull" : "push",
  );
  const [expiry, setExpiry] = useState<string | null>(null);

  const [phase, setPhase] = useState<Phase>("form");
  const [steps, setSteps] = useState<CiSteps>(initialCiSteps);
  const [progress, setProgress] = useState<CiFlowProgress>({});
  const [scopeAnalysis, setScopeAnalysis] = useState<TokenScopeAnalysis | null>(null);

  const { data: accounts = [], isLoading: accountsLoading } = useQuery({
    queryKey: QUERY_KEYS.SERVICE_ACCOUNTS,
    queryFn: () => serviceAccountsApi.list(),
  });
  const { data: policySettings } = useQuery({
    queryKey: TOKEN_POLICY_QUERY_KEY,
    queryFn: () => tokenPolicyApi.get(),
    retry: false,
  });

  const expiryChoices = useMemo(
    () => ciExpiryChoices(policySettings?.policy),
    [policySettings],
  );
  const effectiveExpiry =
    expiry !== null && expiryChoices.options.some((o) => o.value === expiry)
      ? expiry
      : expiryChoices.defaultValue;

  const nameError = validateCiAccountName(newName);
  const nameTaken = accounts.some((a) => a.username === ciAccountUsername(newName));
  const existing = accounts.find((a) => a.id === existingId);
  const canStart =
    accountMode === "new" ? !nameError && !nameTaken : !!existing && existing.is_active;

  const failedStep = CI_STEP_ORDER.find((id) => steps[id].status === "failed");
  const running = CI_STEP_ORDER.some((id) => steps[id].status === "running");

  async function run() {
    setPhase("running");
    const final = await runCiTokenFlow(
      {
        repositoryId: repository.id,
        repositoryKey: repository.key,
        access,
        expiresInDays: effectiveExpiry === "0" ? undefined : Number(effectiveExpiry),
        account:
          accountMode === "new"
            ? { mode: "new", name: newName }
            : { mode: "existing", id: existing!.id, username: existing!.username },
      },
      progress,
      {
        onStep: (id, state) => setSteps((prev) => ({ ...prev, [id]: state })),
        onProgress: setProgress,
      },
      (error, fallback) => apiErrorMessage(error) ?? toUserMessage(error, fallback),
    );
    queryClient.invalidateQueries({ queryKey: QUERY_KEYS.SERVICE_ACCOUNTS });
    queryClient.invalidateQueries({ queryKey: QUERY_KEYS.ADMIN_PERMISSIONS });
    if (final.accountId) {
      queryClient.invalidateQueries({ queryKey: ["service-account-tokens", final.accountId] });
    }
    if (final.token && final.accountId) {
      // A virtual repository serves its members' content, and the account
      // needs read on each private member too. Say so now rather than let
      // the first pull fail. A failed check is not fatal: the token is real.
      if (repository.repo_type === "virtual") {
        try {
          setScopeAnalysis(await getTokenScopeAnalysis(final.accountId, final.token.id));
        } catch {
          setScopeAnalysis(null);
        }
      }
      setPhase("result");
    }
  }

  const handleOpenChange = (open: boolean) => {
    if (!open && !running) onClose();
  };

  return (
    <Dialog open onOpenChange={handleOpenChange}>
      <DialogContent className="w-[min(56rem,calc(100vw-2rem))] max-w-[calc(100%-2rem)] sm:max-w-none max-h-[90vh] overflow-y-auto">
        {phase === "result" && progress.token ? (
          <ResultView
            repository={repository}
            token={progress.token.token}
            expiresAt={progress.token.expires_at}
            policyApplied={progress.token.policy_applied}
            username={progress.accountUsername ?? ""}
            steps={steps}
            scopeAnalysis={scopeAnalysis}
            onDone={onClose}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Create a CI token for {repository.key}</DialogTitle>
              <DialogDescription>{CI_ACCESS_MODEL}</DialogDescription>
            </DialogHeader>

            {phase === "form" ? (
              <div className="space-y-5">
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">Service account</legend>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="ci-account-mode"
                      checked={accountMode === "new"}
                      onChange={() => setAccountMode("new")}
                      className="accent-primary"
                    />
                    New service account
                  </label>
                  {accountMode === "new" && (
                    <div className="ml-6 space-y-1">
                      <Label htmlFor="ci-account-name" className="sr-only">
                        Name
                      </Label>
                      <Input
                        id="ci-account-name"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value.trim().toLowerCase())}
                        aria-invalid={!!nameError || nameTaken}
                      />
                      <p className="text-xs text-muted-foreground">
                        {nameError ??
                          (nameTaken
                            ? `${ciAccountUsername(newName)} already exists. Choose it under Existing service account.`
                            : `Its username will be ${ciAccountUsername(newName)}.`)}
                      </p>
                    </div>
                  )}
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="ci-account-mode"
                      checked={accountMode === "existing"}
                      onChange={() => setAccountMode("existing")}
                      className="accent-primary"
                    />
                    Existing service account
                  </label>
                  {accountMode === "existing" && (
                    <div className="ml-6">
                      <Select value={existingId} onValueChange={setExistingId}>
                        <SelectTrigger aria-label="Existing service account" className="w-full">
                          <SelectValue
                            placeholder={
                              accountsLoading
                                ? "Loading..."
                                : accounts.length === 0
                                  ? "No service accounts yet"
                                  : "Choose a service account"
                            }
                          />
                        </SelectTrigger>
                        <SelectContent>
                          {accounts.map((a) => (
                            <SelectItem key={a.id} value={a.id} disabled={!a.is_active}>
                              {a.username}
                              {a.is_active ? "" : " (inactive)"}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </fieldset>

                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">Access</legend>
                  {(["push", "pull"] as const).map((value) => (
                    <label key={value} className="flex items-start gap-2 text-sm">
                      <input
                        type="radio"
                        name="ci-access"
                        checked={access === value}
                        onChange={() => setAccess(value)}
                        className="accent-primary mt-1"
                      />
                      <span>
                        <span className="block">{value === "push" ? "Push and pull" : "Pull only"}</span>
                        <span className="block text-xs text-muted-foreground">
                          Grants {CI_ACCESS[value].actions.join(" and ")} on this repository.
                          Token scopes: {CI_ACCESS[value].scopes.join(", ")}.
                        </span>
                      </span>
                    </label>
                  ))}
                </fieldset>

                <div className="space-y-1">
                  <Label htmlFor="ci-token-expiry">Token expiry</Label>
                  <Select value={effectiveExpiry} onValueChange={setExpiry}>
                    <SelectTrigger id="ci-token-expiry" className="w-48">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {expiryChoices.options.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {expiryChoices.policyNote && (
                    <p className="text-xs text-muted-foreground">{expiryChoices.policyNote}</p>
                  )}
                </div>

                {repository.repo_type === "virtual" && (
                  <p className="text-xs text-muted-foreground">
                    This is a virtual repository. The account also needs read on each private
                    member it serves; you will see any it cannot reach once the token is made.
                  </p>
                )}
              </div>
            ) : (
              <StepProgress steps={steps} />
            )}

            <DialogFooter>
              {phase === "form" ? (
                <>
                  <Button variant="outline" onClick={onClose}>
                    Cancel
                  </Button>
                  <Button onClick={run} disabled={!canStart}>
                    Create token
                  </Button>
                </>
              ) : (
                <>
                  {failedStep === "account" && (
                    <Button
                      variant="outline"
                      onClick={() => {
                        setSteps(initialCiSteps());
                        setPhase("form");
                      }}
                    >
                      Back
                    </Button>
                  )}
                  {failedStep === "grant" && (
                    <Button variant="outline" asChild>
                      <Link href="/permissions">Open Permissions</Link>
                    </Button>
                  )}
                  <Button variant="outline" onClick={onClose} disabled={running}>
                    Close
                  </Button>
                  {failedStep && (
                    <Button onClick={run} disabled={running}>
                      Retry
                    </Button>
                  )}
                </>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function StepIcon({ status }: { status: CiSteps[CiStepId]["status"] }) {
  switch (status) {
    case "running":
      return <Loader2 className="size-4 animate-spin" aria-hidden />;
    case "done":
      return <CheckCircle2 className="size-4 text-green-600" aria-hidden />;
    case "skipped":
      return <Info className="size-4 text-muted-foreground" aria-hidden />;
    case "failed":
      return <XCircle className="size-4 text-destructive" aria-hidden />;
    default:
      return <CircleDashed className="size-4 text-muted-foreground" aria-hidden />;
  }
}

const STATUS_TEXT: Record<CiSteps[CiStepId]["status"], string> = {
  pending: "Not started",
  running: "In progress",
  done: "Done",
  skipped: "Not needed",
  failed: "Failed",
};

function StepProgress({ steps }: { steps: CiSteps }) {
  return (
    <ol className="space-y-3" aria-label="Progress">
      {CI_STEP_ORDER.map((id, i) => (
        <li key={id} className="flex gap-3" data-testid={`ci-step-${id}`} data-status={steps[id].status}>
          <span className="mt-0.5">
            <StepIcon status={steps[id].status} />
          </span>
          <div className="space-y-0.5">
            <p className="text-sm font-medium">
              {i + 1}. {STEP_LABELS[id]}{" "}
              <span className="font-normal text-muted-foreground">
                ({STATUS_TEXT[steps[id].status]})
              </span>
            </p>
            {steps[id].message && (
              <p
                className={
                  steps[id].status === "failed"
                    ? "text-sm text-destructive"
                    : "text-sm text-muted-foreground"
                }
              >
                {steps[id].message}
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

function ResultView({
  repository,
  token,
  expiresAt,
  policyApplied,
  username,
  steps,
  scopeAnalysis,
  onDone,
}: {
  repository: Repository;
  token: string;
  expiresAt: string | null;
  policyApplied: boolean;
  username: string;
  steps: CiSteps;
  scopeAnalysis: TokenScopeAnalysis | null;
  onDone: () => void;
}) {
  const snippets = useMemo(
    () => buildCiTokenSnippets(repository, token, username),
    [repository, token, username],
  );
  const expiryDate = expiresAt ? new Date(expiresAt) : null;
  const expiryLabel =
    expiryDate && !Number.isNaN(expiryDate.getTime()) ? expiryDate.toLocaleDateString() : null;
  const noGrantMembers =
    scopeAnalysis?.unreachable.flatMap((v) =>
      v.members.filter((m) => m.reason === "no_grant").map((m) => m.repo_key),
    ) ?? [];

  return (
    <>
      <DialogHeader>
        <DialogTitle>CI token for {repository.key}</DialogTitle>
        <DialogDescription>
          Copy this token now. You will not be able to see it again.
        </DialogDescription>
      </DialogHeader>

      <StepProgress steps={steps} />

      <div className="space-y-2">
        <div className="flex items-center gap-2 rounded-md border bg-muted p-3">
          <code className="flex-1 break-all text-sm" data-testid="ci-token-value">
            {token}
          </code>
          <CopyButton value={token} />
        </div>
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <CalendarClock className="size-3.5 shrink-0" />
          <span>
            {expiryLabel
              ? `Expires ${expiryLabel}${policyApplied ? " · set by instance policy" : ""}`
              : "Never expires"}
            {" · "}Service account {username}
          </span>
        </div>
      </div>

      {noGrantMembers.length > 0 && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertTitle>Some members are out of reach</AlertTitle>
          <AlertDescription>
            {username} has no read grant on {noGrantMembers.join(", ")}, so this token cannot
            pull their content through {repository.key}. Grant read on those repositories on
            the Permissions page.
          </AlertDescription>
        </Alert>
      )}

      <div className="space-y-2">
        <h4 className="text-sm font-semibold">Use it in your client</h4>
        <p className="text-xs text-muted-foreground">
          Store the token as a CI secret rather than in the repository. Where a client asks for a
          username and a password, any username works and the token is the password.
        </p>
        {snippets.kind === "variants" ? (
          <Tabs defaultValue={snippets.defaultKey}>
            <TabsList className="h-auto flex-wrap">
              {snippets.variants.map((v) => (
                <TabsTrigger key={v.key} value={v.key}>
                  {v.label}
                </TabsTrigger>
              ))}
            </TabsList>
            {snippets.variants.map((v) => (
              <TabsContent key={v.key} value={v.key} className="mt-4">
                <StepsList steps={v.steps} />
              </TabsContent>
            ))}
          </Tabs>
        ) : (
          <StepsList steps={snippets.steps} />
        )}
      </div>

      <DialogFooter>
        <Button onClick={onDone}>Done</Button>
      </DialogFooter>
    </>
  );
}
