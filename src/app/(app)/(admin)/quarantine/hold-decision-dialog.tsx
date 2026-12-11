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
  const ready = !needsLookup || (review && !review.error && (!digest || supportsDigest));

  const mutation = useMutation({
    mutationFn: () => target === "release"
      ? quarantineApi.release(artifactId, digest)
      : quarantineApi.reject(artifactId, reason.trim(), digest),
    onSuccess: (result) => {
      for (const queryKey of [
        QUARANTINE_HOLDS_QUERY_KEY, HOLD_SUMMARY_QUERY_KEY,
        ["artifacts", hold.repositoryKey], ["artifact-tree", hold.repositoryKey],
        ["quarantine-status", artifactId],
      ]) {
        queryClient.invalidateQueries({ queryKey });
      }
      const verb = target === "release" ? "released" : "rejected";
      if (result.moved_to_digest) {
        toast.warning(`The reviewed image (${result.held_digest ?? digest}) was ${verb}. The tag now points to ${result.moved_to_digest}, which was left unchanged.`);
      } else {
        const label = target === "release" ? "Released" : "Rejected";
        toast.success(`${label} ${hold.name}${hold.version ? `@${hold.version}` : ""}`);
      }
      onClose();
    },
    onError: mutationErrorToast(`Could not ${target} artifact`),
  });

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !mutation.isPending) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {target === "release" ? "Release " : "Reject "}
            {hold.name}
            {hold.version ? `@${hold.version}` : ""}
          </DialogTitle>
          <DialogDescription>
            {target === "release"
              ? hold.kind === "expired"
                ? "This clears the expired quarantine label. Downloads already work because the window lapsed."
                : "This lifts the hold. Clients can download the package immediately."
              : "Rejecting is permanent: the artifact stays blocked and cannot be released afterwards. The reason is stored on the artifact and recorded in the audit log."}
          </DialogDescription>
        </DialogHeader>

        {needsLookup && !review && <p role="status">Loading artifact for review…</p>}
        {digest && (
          <p className="text-sm">Image digest <code className="break-all">{digest}</code></p>
        )}
        {review?.error && <p role="alert">{review.error}</p>}
        {digest && health.isPending && <p role="status">Checking backend version…</p>}
        {digest && !health.isPending && !supportsDigest && (
          <p role="alert">
            This action requires backend {minimum} or later to apply it to the reviewed image.
          </p>
        )}

        {target === "reject" && (
          <Alert variant="destructive">
            <AlertTriangle className="size-4" />
            <AlertDescription>
              Confirm you mean to permanently refuse {hold.name}
              {hold.version ? `@${hold.version}` : ""}.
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
