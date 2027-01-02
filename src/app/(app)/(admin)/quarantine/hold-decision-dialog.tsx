import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { adminApi } from "@/lib/api/admin";
import { artifactsApi } from "@/lib/api/artifacts";
import { quarantineApi } from "@/lib/api/quarantine";
import { HOLD_SUMMARY_QUERY_KEY, QUARANTINE_HOLDS_QUERY_KEY, type QuarantineHold } from "@/lib/api/holds";
import { backendAtLeast } from "@/lib/backend-version";
import { isOciManifestPath, ociExpectedDigest } from "@/lib/quarantine";
import { mutationErrorToast, toUserMessage } from "@/lib/error-utils";
import { ApiError } from "@/lib/api/fetch";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";

export type HoldAction = { hold: QuarantineHold; artifactId: string; target: "release" | "reject" };

export function HoldDecisionDialog({ action, onClose }: { action: HoldAction; onClose: () => void }) {
  const { hold, artifactId, target } = action;
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [review, setReview] = useState<{ digest?: string; error?: string } | null>(null);
  const needsLookup = !hold.path || isOciManifestPath(hold.path);

  // The queue omits the checksum. Read it once per confirmation and keep the
  // displayed digest even if the queue refetches or the tag moves.
  useEffect(() => {
    if (!needsLookup) return;
    let open = true;
    artifactsApi.getById(artifactId).then((artifact) => {
      if (!open) return;
      if (!artifact.path || (hold.path && artifact.path !== hold.path)) {
        throw new Error("Artifact path changed or is unavailable. Refresh the queue and try again.");
      }
      const digest = ociExpectedDigest(artifact);
      if (isOciManifestPath(artifact.path) && !digest) {
        throw new Error("The image digest is unavailable. Refresh the queue and try again.");
      }
      setReview({ digest });
    }).catch((error: unknown) => {
      if (open) setReview({ error: toUserMessage(error, "Could not load the artifact for review.") });
    });
    return () => { open = false; };
  }, [artifactId, hold.path, needsLookup]);

  const digest = review?.digest;
  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => adminApi.getHealth(),
    staleTime: 5 * 60 * 1000,
    enabled: !!digest,
  });
  const minimum = target === "release" ? "1.12.4" : "1.12.0";
  const supportsDigest = backendAtLeast(health.data?.version, minimum);
  const healthUnknown = !!digest && health.isError && !health.data;
  const ready = !needsLookup || (review && !review.error && (!digest || (!healthUnknown && supportsDigest)));
  const packageLabel = `${hold.name}${hold.version ? `@${hold.version}` : ""}`;

  const refreshHoldQueries = () => {
    for (const queryKey of [
      QUARANTINE_HOLDS_QUERY_KEY, HOLD_SUMMARY_QUERY_KEY,
      ["artifacts", hold.repositoryKey], ["artifact-tree", hold.repositoryKey],
      ["quarantine-status", artifactId],
    ]) {
      queryClient.invalidateQueries({ queryKey });
    }
  };

  const mutation = useMutation({
    mutationFn: () => target === "release"
      ? quarantineApi.release(artifactId, digest)
      : quarantineApi.reject(artifactId, reason.trim(), digest),
    onSuccess: (result) => {
      refreshHoldQueries();
      const verb = target === "release" ? "released" : "rejected";
      if (result.moved_to_digest) {
        toast.warning(`The reviewed image (${result.held_digest ?? digest}) was ${verb}. The tag now points to ${result.moved_to_digest}, which was left unchanged.`);
      } else {
        const label = target === "release" ? "Released" : "Rejected";
        toast.success(`${label} ${packageLabel}`);
      }
      onClose();
    },
    onError: (error) => {
      mutationErrorToast(`Could not ${target} artifact`)(error);
      if (isConflict(error)) {
        queryClient.invalidateQueries({ queryKey: QUARANTINE_HOLDS_QUERY_KEY });
        queryClient.invalidateQueries({ queryKey: HOLD_SUMMARY_QUERY_KEY });
        onClose();
      }
    },
  });

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !mutation.isPending) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {target === "release" ? "Release " : "Reject "}
            {packageLabel}
          </DialogTitle>
          <DialogDescription>
            {target === "release"
              ? hold.kind === "expired"
                ? "This clears the expired quarantine label. Downloads already work because the window lapsed."
                : hold.holdSource === "scan_policy"
                  ? "This lifts the hold. The scan policy can still refuse the download."
                  : "This lifts the hold. Clients can download the package immediately."
              : "Rejecting is permanent: the artifact stays blocked and cannot be released afterwards. The reason is stored on the artifact and recorded in the audit log."}
          </DialogDescription>
        </DialogHeader>

        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Repository</dt>
          <dd className="font-mono text-xs">{hold.repositoryKey}</dd>
          <dt className="text-muted-foreground">Path</dt>
          <dd className="break-all font-mono text-xs">{hold.path || "—"}</dd>
        </dl>

        {needsLookup && !review && <p role="status">Loading artifact for review…</p>}
        {digest && (
          <p className="text-sm">Image digest <code className="break-all">{digest}</code></p>
        )}
        {review?.error && <p role="alert">{review.error}</p>}
        {digest && health.isPending && <p role="status">Checking backend version…</p>}
        {healthUnknown && (
          <div className="space-y-2">
            <p role="alert">Could not check the backend version.</p>
            <Button variant="outline" size="sm" onClick={() => health.refetch()} disabled={health.isFetching}>
              Retry
            </Button>
          </div>
        )}
        {digest && !health.isPending && !healthUnknown && !supportsDigest && (
          <p role="alert">
            This action requires backend {minimum} or later to apply it to the reviewed image.
          </p>
        )}

        {target === "reject" && (
          <Alert variant="destructive">
            <AlertTriangle className="size-4" />
            <AlertDescription>
              Confirm you mean to permanently refuse {packageLabel} in {hold.repositoryKey}.
            </AlertDescription>
          </Alert>
        )}

        {target === "reject" && (
          <div className="space-y-1 py-2">
            <Textarea
              placeholder="Reason (optional)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-label="Rejection reason"
            />
            <p className="text-xs text-muted-foreground">
              Recorded in the audit log with this decision.
            </p>
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={mutation.isPending}>Cancel</Button>
          <Button
            variant={target === "reject" ? "destructive" : "default"}
            disabled={mutation.isPending || !ready}
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
            Confirm
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function isConflict(error: unknown): boolean {
  if (error instanceof ApiError) return error.status === 409;
  return !!error && typeof error === "object" && "status" in error && (error as { status: unknown }).status === 409;
}
