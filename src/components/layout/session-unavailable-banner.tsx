"use client";

import { RefreshCw } from "lucide-react";
import { useAuth } from "@/providers/auth-provider";

/**
 * Shown while the session check is answered 503 or 429 (#1281). Without it a
 * server shedding load on page load made the shell look signed out.
 */
export function SessionUnavailableBanner() {
  const { sessionUnavailable, retrySessionCheck } = useAuth();

  if (!sessionUnavailable) return null;
  const n = sessionUnavailable.retryInSeconds;

  return (
    <div
      role="alert"
      className="sticky top-0 z-50 flex flex-wrap items-center justify-center gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-center text-sm text-amber-800 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200"
    >
      <RefreshCw className="size-4 shrink-0" aria-hidden="true" />
      <span>
        The server is busy, so your session could not be checked yet. Trying
        again in {n} second{n === 1 ? "" : "s"}.{" "}
        <button
          type="button"
          onClick={retrySessionCheck}
          className="font-semibold underline underline-offset-2"
        >
          Retry now
        </button>
      </span>
    </div>
  );
}
