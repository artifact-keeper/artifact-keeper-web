"use client";

import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, AlertTriangle, XCircle, CheckCircle } from "lucide-react";
import { toast } from "sonner";

import { promotionApi } from "@/lib/api/promotion";
import { repositoriesApi } from "@/lib/api/repositories";
import { mutationErrorToast } from "@/lib/error-utils";
import type {
  StagingArtifact,
  BulkPromoteRequest,
  BulkPromotionResponse,
  PolicyViolation,
} from "@/types/promotion";
import type { Repository } from "@/types";
import { useAuth } from "@/providers/auth-provider";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { SEVERITY_COLORS } from "@/types/promotion";

import { ArtifactListPreview } from "./artifact-list-preview";
import { PromotionResult, promotionNeedsReview, refusedByPolicy } from "./promotion-result";

function SkipPolicyCheckbox({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-3 p-3 rounded-md bg-orange-50/50 dark:bg-orange-950/20 border border-orange-200 dark:border-orange-900">
      <Checkbox
        id="skip-policy"
        checked={checked}
        onCheckedChange={(next) => onChange(next === true)}
      />
      <div className="space-y-0.5">
        <Label htmlFor="skip-policy" className="text-sm font-medium cursor-pointer">
          Skip policy check (Admin override)
        </Label>
        <p className="text-xs text-muted-foreground">
          This will promote artifacts with policy violations.
        </p>
      </div>
    </div>
  );
}

interface PromotionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sourceRepoKey: string;
  sourceRepoFormat: string;
  selectedArtifacts: StagingArtifact[];
  onSuccess?: () => void;
}

export function PromotionDialog({
  open,
  onOpenChange,
  sourceRepoKey,
  sourceRepoFormat,
  selectedArtifacts,
  onSuccess,
}: PromotionDialogProps) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const isAdmin = user?.is_admin ?? false;

  const [targetRepo, setTargetRepo] = useState("");
  const [notes, setNotes] = useState("");
  const [skipPolicyCheck, setSkipPolicyCheck] = useState(false);

  // If this staging repo has a linked release target, the backend requires
  // promotions to go there, so lock the picker to it rather than making the
  // operator re-pick (and risk a rejection) every time. Free picker otherwise.
  const { data: releaseTarget, isLoading: targetLoading } = useQuery({
    queryKey: ["repository", sourceRepoKey, "release-target"],
    queryFn: () => repositoriesApi.getReleaseTarget(sourceRepoKey),
    enabled: open,
  });
  const lockedKey =
    releaseTarget?.linked && releaseTarget.release_repository_key
      ? releaseTarget.release_repository_key
      : null;

  // Fetch release repositories matching the source format. Skipped when a
  // linked target locks the picker — the list is never shown in that case.
  const { data: releaseRepos, isLoading: reposLoading } = useQuery({
    queryKey: ["release-repos", sourceRepoFormat],
    queryFn: () => promotionApi.listReleaseRepos({ format: sourceRepoFormat }),
    enabled: open && !lockedKey,
  });

  // Collect all policy violations from selected artifacts
  const allViolations = useMemo(() => {
    const violations: Array<{ artifact: StagingArtifact; violation: PolicyViolation }> = [];
    for (const artifact of selectedArtifacts) {
      if (artifact.policy_result?.violations) {
        for (const v of artifact.policy_result.violations) {
          violations.push({ artifact, violation: v });
        }
      }
    }
    return violations;
  }, [selectedArtifacts]);

  const hasBlockingViolations = allViolations.some(
    (v) => v.violation.severity === "critical" || v.violation.severity === "high"
  );

  // A reviewer's rejection is not a policy violation to skip past: the
  // artifact is refused until corrected content is uploaded.
  const rejectedCount = selectedArtifacts.filter((a) => a.policy_status === "rejected").length;
  const canSkipPolicy = isAdmin && hasBlockingViolations && rejectedCount === 0;

  // The last promotion's per-artifact outcome, kept on screen when it has
  // something to read (a refusal, or per-rule gate decisions) instead of
  // being reduced to a toast.
  const [outcome, setOutcome] = useState<BulkPromotionResponse | null>(null);
  // The same promotion for the artifacts of `outcome` that a policy refused,
  // for an administrator to repeat without the policy check.
  const [overrideRequest, setOverrideRequest] = useState<BulkPromoteRequest | null>(null);

  const resetForm = () => {
    setTargetRepo("");
    setNotes("");
    setSkipPolicyCheck(false);
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setOutcome(null);
      setOverrideRequest(null);
      setSkipPolicyCheck(false);
    }
    onOpenChange(next);
  };

  const promoteMutation = useMutation({
    mutationFn: (req: BulkPromoteRequest) => promotionApi.promoteBulk(sourceRepoKey, req),
    onSuccess: (result, req) => {
      if (result.promoted === result.total) {
        toast.success(`Successfully promoted ${result.promoted} artifact(s)`);
      } else {
        toast.warning(
          `Promoted ${result.promoted} of ${result.total} artifacts. ${result.failed} failed.`
        );
      }
      queryClient.invalidateQueries({ queryKey: ["staging-artifacts", sourceRepoKey] });
      queryClient.invalidateQueries({ queryKey: ["promotion-history", sourceRepoKey] });
      // The server reports one result per requested artifact, in that order.
      const results = result.results ?? [];
      const rejectedIds = selectedArtifacts
        .filter((a) => a.policy_status === "rejected")
        .map((a) => a.id);
      const overridable =
        isAdmin && !req.skip_policy_check && results.length === req.artifact_ids.length
          ? req.artifact_ids.filter(
              (id, i) => refusedByPolicy(results[i]) && !rejectedIds.includes(id)
            )
          : [];
      setOverrideRequest(
        overridable.length > 0
          ? { ...req, artifact_ids: overridable, skip_policy_check: true }
          : null
      );
      resetForm();
      onSuccess?.();
      if (promotionNeedsReview(result)) {
        setOutcome(result);
      } else {
        handleOpenChange(false);
      }
    },
    onError: mutationErrorToast("Promotion failed"),
  });

  const handlePromote = () => {
    const target = lockedKey ?? targetRepo;
    if (!target) {
      toast.error("Please select a target repository");
      return;
    }
    promoteMutation.mutate({
      target_repository: target,
      artifact_ids: selectedArtifacts.map((a) => a.id),
      skip_policy_check: canSkipPolicy && skipPolicyCheck,
      notes: notes || undefined,
    });
  };

  const targetRepoList = releaseRepos?.items ?? [];

  if (outcome) {
    return (
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Promotion result</DialogTitle>
            <DialogDescription>
              Each artifact&apos;s gate decisions, as the server evaluated them.
            </DialogDescription>
          </DialogHeader>
          <PromotionResult result={outcome} />
          {overrideRequest && (
            <SkipPolicyCheckbox checked={skipPolicyCheck} onChange={setSkipPolicyCheck} />
          )}
          <DialogFooter>
            {overrideRequest && (
              <Button
                variant="destructive"
                disabled={!skipPolicyCheck || promoteMutation.isPending}
                onClick={() => promoteMutation.mutate(overrideRequest)}
              >
                {promoteMutation.isPending
                  ? "Promoting..."
                  : `Promote refused (${overrideRequest.artifact_ids.length})`}
              </Button>
            )}
            <Button onClick={() => handleOpenChange(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            Promote Artifacts
            <ArrowRight className="size-4 text-muted-foreground" />
            <span className="text-muted-foreground font-normal">Release</span>
          </DialogTitle>
          <DialogDescription>
            Promote {selectedArtifacts.length} artifact
            {selectedArtifacts.length !== 1 ? "s" : ""} from staging to a release repository.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Target Repository */}
          <div className="space-y-2">
            <Label>Target Repository</Label>
            {targetLoading ? (
              <Skeleton className="h-10 w-full" />
            ) : lockedKey ? (
              <>
                <div className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
                  <span className="font-medium">{lockedKey}</span>
                  <Badge variant="secondary" className="text-xs">
                    Linked release target
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  This staging repository is linked to a release target, so
                  promotions always go here.
                </p>
              </>
            ) : (
              <Select value={targetRepo} onValueChange={setTargetRepo} disabled={reposLoading}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder={reposLoading ? "Loading..." : "Select target repository"} />
                </SelectTrigger>
                <SelectContent>
                  {targetRepoList.length === 0 ? (
                    <div className="p-2 text-sm text-muted-foreground">
                      No release repositories found for {sourceRepoFormat}
                    </div>
                  ) : (
                    targetRepoList.map((repo: Repository) => (
                      <SelectItem key={repo.id} value={repo.key}>
                        {repo.key} ({repo.name})
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
            )}
          </div>

          {/* Selected Artifacts Summary */}
          <ArtifactListPreview
            artifacts={selectedArtifacts}
            renderTrailing={(artifact) => {
              const icons: Record<string, React.ReactNode> = {
                passing: <CheckCircle className="size-3.5 text-green-500" />,
                failing: <XCircle className="size-3.5 text-red-500" />,
                warning: <AlertTriangle className="size-3.5 text-yellow-500" />,
                rejected: <XCircle className="size-3.5 text-red-500" aria-label="rejected" />,
              };
              return artifact.policy_status ? icons[artifact.policy_status] : null;
            }}
          />

          {rejectedCount > 0 && (
            <p className="text-sm text-destructive">
              {rejectedCount} of {selectedArtifacts.length} selected{" "}
              {rejectedCount === 1 ? "was" : "were"} rejected and will be refused
              until corrected content is uploaded.
            </p>
          )}

          {/* Policy Violations Warning */}
          {allViolations.length > 0 && (
            <div className="space-y-2">
              <Label className="flex items-center gap-2 text-yellow-600 dark:text-yellow-400">
                <AlertTriangle className="size-4" />
                Policy Violations ({allViolations.length})
              </Label>
              <ScrollArea className="h-24 rounded-md border border-yellow-200 dark:border-yellow-900 bg-yellow-50/50 dark:bg-yellow-950/20">
                <div className="p-2 space-y-1">
                  {allViolations.slice(0, 10).map((item, idx) => (
                    <div key={idx} className="flex items-start gap-2 text-xs">
                      <Badge
                        className={`shrink-0 text-[10px] ${SEVERITY_COLORS[item.violation.severity]}`}
                      >
                        {item.violation.severity}
                      </Badge>
                      <span className="text-muted-foreground">
                        {item.artifact.name}: {item.violation.message}
                      </span>
                    </div>
                  ))}
                  {allViolations.length > 10 && (
                    <p className="text-xs text-muted-foreground italic">
                      ...and {allViolations.length - 10} more
                    </p>
                  )}
                </div>
              </ScrollArea>
            </div>
          )}

          {/* Notes */}
          <div className="space-y-2">
            <Label htmlFor="promo-notes">Notes (optional)</Label>
            <Textarea
              id="promo-notes"
              placeholder="Add notes about this promotion..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
            />
          </div>

          {/* Skip Policy Check (Admin only) */}
          {canSkipPolicy && (
            <SkipPolicyCheckbox checked={skipPolicyCheck} onChange={setSkipPolicyCheck} />
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={handlePromote}
            disabled={
              promoteMutation.isPending ||
              selectedArtifacts.length === 0 ||
              !(lockedKey ?? targetRepo) ||
              (hasBlockingViolations && !skipPolicyCheck)
            }
          >
            {promoteMutation.isPending ? "Promoting..." : "Promote"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
