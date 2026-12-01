"use client";

import { useQuery } from "@tanstack/react-query";
import { CopyButton } from "@/components/common/copy-button";
import { artifactsApi } from "@/lib/api/artifacts";
import { packageFilesRootPath } from "@/lib/package-files";
import { currentRegistryHost, getInstallCommand, getPackageDownloadCommand } from "@/lib/package-utils";
import { getActiveInstanceBaseUrl } from "@/lib/sdk-client";

export function PackageInstallCommand({
  packageName,
  version,
  format,
  repositoryKey,
  compact = false,
}: {
  packageName: string;
  version?: string;
  format: string;
  repositoryKey: string;
  compact?: boolean;
}) {
  const nativeCommand = getInstallCommand(packageName, version, format, {
    host: currentRegistryHost(),
    repoKey: repositoryKey,
  });
  const root = packageFilesRootPath(format, packageName);
  const baseUrl = typeof window === "undefined" ? "" : new URL(
    getActiveInstanceBaseUrl() || window.location.origin, window.location.origin,
  ).href;
  const { data: files, isLoading, error } = useQuery({
    queryKey: ["package-download-files", baseUrl, repositoryKey, root],
    enabled: nativeCommand === null && !!root && !!version && !!baseUrl,
    staleTime: 60_000,
    queryFn: async () => {
      const files: { path: string; version?: string; command: string }[] = [];
      for (let page = 1; ; page++) {
        const result = await artifactsApi.list(repositoryKey, {
          path_prefix: `${root}/`, page, per_page: 100,
        });
        for (const artifact of result.items) {
          if (!artifact.path.startsWith(`${root}/`)) continue;
          files.push({
            path: artifact.path,
            version: artifact.version,
            command: getPackageDownloadCommand(baseUrl, repositoryKey, [artifact.path]),
          });
        }
        if (page >= result.pagination.total_pages || result.items.length === 0) break;
      }
      return files;
    },
  });
  const command = nativeCommand ?? (version && files?.filter((file) =>
    file.version ? file.version === version : file.path.startsWith(`${root}/${version}/`),
  ).map((file) => file.command).join("\n"));

  if (!command || (nativeCommand === null && error)) {
    return (
      <span className="text-xs text-muted-foreground" role={error ? "alert" : "status"}>
        {error ? "Could not load download commands. Reload to retry." :
          isLoading ? "Loading download commands..." : "No files found for this version."}
      </span>
    );
  }
  if (compact) return <CopyButton value={command} label="Copy install command" />;

  return (
    <div>
      <div className="relative">
        <pre className="rounded-lg bg-muted p-3 pr-10 text-xs font-mono overflow-x-auto">{command}</pre>
        <div className="absolute top-2 right-2">
          <CopyButton value={command} label="Copy install command" />
        </div>
      </div>
      {nativeCommand === null && (
        <p className="mt-2 text-xs text-muted-foreground">
          Set AK_TOKEN to an API token with read access. Files are saved under their repository paths.
        </p>
      )}
    </div>
  );
}
