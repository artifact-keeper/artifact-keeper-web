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
  display = "block",
}: {
  packageName: string;
  version?: string;
  format: string;
  repositoryKey: string;
  display?: "block" | "inline" | "copy";
}) {
  const nativeCommand = getInstallCommand(packageName, version, format, {
    host: currentRegistryHost(),
    repoKey: repositoryKey,
  });
  const root = packageFilesRootPath(format, packageName);
  const baseUrl = typeof window === "undefined" ? "" : new URL(
    getActiveInstanceBaseUrl() || window.location.origin, window.location.origin,
  ).href;
  const { data: downloadCommand, isLoading, error } = useQuery({
    queryKey: ["package-download-files", baseUrl, repositoryKey, root],
    enabled: nativeCommand === null && !!root && !!version && !!baseUrl,
    staleTime: 60_000,
    queryFn: async () => {
      const files: { path: string; version?: string }[] = [];
      for (let page = 1; ; page++) {
        const result = await artifactsApi.list(repositoryKey, {
          path_prefix: `${root}/`, page, per_page: 100,
        });
        for (const { path, version } of result.items) files.push({ path, version });
        if (page >= result.pagination.total_pages || result.items.length === 0) break;
      }
      return files;
    },
    select: (files) => version && files.filter((file) =>
      file.path.startsWith(`${root}/`) &&
      (file.version ? file.version === version : file.path.startsWith(`${root}/${version}/`)),
    ).map((file) => getPackageDownloadCommand(baseUrl, repositoryKey, file.path)).join("\n"),
  });
  const command = nativeCommand ?? downloadCommand;

  if (!command || (nativeCommand === null && error)) {
    return (
      <span className="text-xs text-muted-foreground" role={error ? "alert" : "status"}>
        {error ? "Could not load download commands. Reload to retry." :
          isLoading ? "Loading download commands..." : "No files found for this version."}
      </span>
    );
  }
  const copy = <CopyButton value={command} label="Copy install command" />;
  if (display === "copy") return copy;
  if (display === "inline") return (
    <div className="flex items-center gap-2">
      <code className="max-w-[200px] truncate rounded bg-muted px-1.5 py-0.5 text-xs">{command}</code>
      {copy}
    </div>
  );

  return (
    <div>
      <div className="relative">
        <pre className="rounded-lg bg-muted p-3 pr-10 text-xs font-mono overflow-x-auto">{command}</pre>
        <div className="absolute top-2 right-2">
          {copy}
        </div>
      </div>
      {nativeCommand === null && (
        <p className="mt-2 text-xs text-muted-foreground">
          Set AK_TOKEN to an API token with read access. Requires curl 7.83 or later.
        </p>
      )}
    </div>
  );
}
