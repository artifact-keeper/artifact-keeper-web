import { AlertTriangle } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { consecutiveFailuresLabel, type PeerHealth } from "../_lib/peer-health";

const WARN_STYLE =
  "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-400";

/** Warning badge for a peer whose probes or transfers keep failing (#1289) */
export function PeerFailuresBadge({ health }: { health: PeerHealth }) {
  if (!health.failing || health.consecutiveFailures === null) return null;
  return (
    <Badge
      variant="outline"
      className={`text-xs ${WARN_STYLE}`}
      data-testid="peer-failures"
    >
      <AlertTriangle aria-hidden="true" />
      {consecutiveFailuresLabel(health.consecutiveFailures)}
    </Badge>
  );
}

/** When a peer's transfer backoff ends, while it is still running (#1289) */
export function PeerBackoffNote({ health }: { health: PeerHealth }) {
  if (!health.backoffUntil) return null;
  return (
    <p
      className="text-xs text-amber-700 dark:text-amber-400"
      data-testid="peer-backoff"
    >
      Backing off until {health.backoffUntil.toLocaleString()}
    </p>
  );
}
