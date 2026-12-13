import type { PeerInstance } from "@/lib/api/replication";

export interface PeerHealth {
  /** `null` when the backend does not report it (before 1.13.0) */
  consecutiveFailures: number | null;
  /** Set only while the backoff is still running at `now` */
  backoffUntil: Date | null;
  /** `null` when the backend does not report it (before 1.13.0) */
  transferFailuresTotal: number | null;
  failing: boolean;
}

export function peerHealth(
  peer: Pick<
    PeerInstance,
    "consecutive_failures" | "backoff_until" | "transfer_failures_total"
  >,
  now: Date,
): PeerHealth {
  const consecutiveFailures = peer.consecutive_failures ?? null;
  const transferFailuresTotal = peer.transfer_failures_total ?? null;

  let backoffUntil: Date | null = null;
  if (peer.backoff_until) {
    const until = new Date(peer.backoff_until);
    if (!Number.isNaN(until.getTime()) && until.getTime() > now.getTime()) {
      backoffUntil = until;
    }
  }

  return {
    consecutiveFailures,
    backoffUntil,
    transferFailuresTotal,
    failing: (consecutiveFailures ?? 0) > 0,
  };
}

export function consecutiveFailuresLabel(count: number): string {
  return count === 1 ? "1 failure in a row" : `${count} failures in a row`;
}
