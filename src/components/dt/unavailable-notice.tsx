import { AlertTriangle } from "lucide-react";

/**
 * Why a Dependency-Track section has no data. Only an integration that is
 * configured can be down; one that is off will not come back on its own (#1460).
 */
export function DtUnavailableNotice({
  enabled,
  children,
}: {
  enabled: boolean;
  /** What is missing while the configured service is down. */
  children: React.ReactNode;
}) {
  if (!enabled) {
    return (
      <p className="text-sm text-muted-foreground">
        The Dependency-Track integration is not configured on this server, so
        there is no Dependency-Track data. This says nothing about
        vulnerabilities.
      </p>
    );
  }
  return (
    <div className="flex items-start gap-3 rounded-lg border border-yellow-300 bg-yellow-50 p-4 dark:border-yellow-800 dark:bg-yellow-950/30">
      <AlertTriangle className="size-5 text-yellow-600 dark:text-yellow-500 shrink-0 mt-0.5" />
      <div>
        <p className="text-sm font-medium text-yellow-800 dark:text-yellow-400">
          Dependency-Track is unavailable
        </p>
        <p className="text-xs text-yellow-700 dark:text-yellow-500 mt-1">
          {children}
        </p>
      </div>
    </div>
  );
}
