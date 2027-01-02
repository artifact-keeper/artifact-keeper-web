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
    protocol: typeof window === "undefined" ? undefined : window.location.protocol,
  });
  const root = packageFilesRootPath(format, packageName);
  const baseUrl = typeof window === "undefined" ? "" : new URL(
    getActiveInstanceBaseUrl() || window.location.origin, window.location.origin,
  ).href;
  const { data: download, isLoading, error } = useQuery({
    queryKey: ["artifacts", repositoryKey, "package-download-files", baseUrl, root],
    enabled: nativeCommand === null && !!root && !!version && !!baseUrl,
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
    select: (files) => {
      const commands: string[] = [];
      let skipped = 0;
      for (const file of version ? files : []) {
        if (!file.path.startsWith(`${root}/`) ||
          !(file.version ? file.version === version : file.path.startsWith(`${root}/${version}/`))) continue;
        // One unsafe path must not hide the commands for every other file.
        try {
          commands.push(getPackageDownloadCommand(baseUrl, repositoryKey, file.path));
        } catch {
          skipped++;
        }
      }
      return { command: commands.join("\n"), skipped };
    },
  });
  const command = nativeCommand ?? download?.command;
  const skipped = nativeCommand === null && download?.skipped
    ? `${download.skipped} ${download.skipped === 1 ? "file" : "files"} skipped: unsafe path.`
    : null;

  if (!command || (nativeCommand === null && error)) {
    return (
      <span className="text-xs text-muted-foreground" role={error ? "alert" : "status"}>
        {error ? "Could not load download commands. Reload to retry." :
          isLoading ? "Loading download commands..." :
          !root ? "No download command for this format." :
          skipped ?? "No files found for this version."}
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
      <div className="flex items-start gap-2 rounded-lg bg-muted p-3">
        <pre className="min-w-0 flex-1 whitespace-pre-wrap break-words text-xs font-mono">{command}</pre>
        {copy}
      </div>
      {command.includes("$AK_TOKEN") && (
        <p className="mt-2 text-xs text-muted-foreground">
          Set AK_TOKEN to an API token with read access. For a public repository, remove the -H option.
          {skipped && ` ${skipped}`}
        </p>
      )}
    </div>
  );
}
