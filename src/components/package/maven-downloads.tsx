"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CopyButton } from "@/components/common/copy-button";
import { artifactsApi } from "@/lib/api/artifacts";
import { repositoriesApi } from "@/lib/api/repositories";
import { treeApi } from "@/lib/api/tree";
import { packageFilesRootPath, repositoryRelativeTreePath } from "@/lib/package-files";
import type { TreeNode } from "@/types/tree";

export function useLocalMaven(repositoryKey?: string, format?: string) {
  const enabled = !!repositoryKey && format === "maven";
  const { data } = useQuery({
    queryKey: ["repository", repositoryKey],
    queryFn: () => repositoriesApi.get(repositoryKey!),
    enabled,
  });
  return enabled && data?.repo_type === "local";
}

export function MavenFileActions({ repo, node }: { repo: string; node: TreeNode }) {
  const [pending, setPending] = useState(false);
  const path = repositoryRelativeTreePath(repo, node.path);
  const segments = path.split("/");
  if (node.has_children || !["artifact", "metadata"].includes(node.type) ||
      segments.some((part) => !part || part === "." || part === "..")) return null;

  // Encode each segment once. The ticket is bound to the exact request path.
  const encoded = segments.map(encodeURIComponent).join("/");
  const url = artifactsApi.getAbsoluteDownloadUrl(repo, encoded);
  async function download() {
    setPending(true);
    try {
      const ticket = await artifactsApi.createDownloadTicket(repo, encoded);
      const link = document.createElement("a");
      link.href = artifactsApi.getDownloadUrl(repo, encoded) + "?ticket=" + encodeURIComponent(ticket);
      link.download = node.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch {
      toast.error("Could not start download. Check your access and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex items-center shrink-0 gap-1">
      <Button variant="ghost" size="icon-sm" disabled={pending} onClick={download}
        aria-label={`Download ${node.name}`} title={`Download ${node.name}`}>
        {pending ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
      </Button>
      <CopyButton value={url} label={`Copy download URL for ${node.name}`} />
    </div>
  );
}

export function MavenDownloads({ repo, name, version }: {
  repo: string;
  name: string;
  version: string;
}) {
  const [open, setOpen] = useState(false);
  const root = packageFilesRootPath("maven", name);
  const path = `${root}/${version}`;
  // Share the Files tree cache. Never fetch every version on page load.
  const { data, isError, isLoading, refetch } = useQuery({
    queryKey: ["tree-children", repo, path],
    queryFn: () => treeApi.getChildren({
      repository_key: repo, path, include_metadata: true,
    }),
    enabled: open,
  });
  if (!root || !version || version.includes("/")) return null;
  const files = data?.filter((node) =>
    !node.has_children && (node.type === "artifact" || node.type === "metadata")
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" aria-label={`Download files for ${version}`}>
          <Download className="size-4" /> Download <ChevronDown className="size-3" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={`Files for ${version}`}
        className="w-[min(30rem,calc(100vw-2rem))] p-0 text-sm">
        <p className="border-b px-3 py-2 font-medium break-all">Files for {version}</p>
        {isLoading ? (
          <p role="status" className="p-3 text-muted-foreground">Loading files…</p>
        ) : isError ? (
          <div role="alert" className="p-3">Could not load files.
            <Button size="sm" variant="link" onClick={() => refetch()}>Retry</Button>
          </div>
        ) : files?.length ? (
          <ul className="max-h-72 overflow-y-auto divide-y">
            {files.map((node) => (
              <li key={node.path} className="flex items-center gap-2 pl-3 pr-2 py-1 hover:bg-muted">
                <bdi className="flex-1 break-all font-mono text-xs">{node.name}</bdi>
                <MavenFileActions repo={repo} node={node} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="p-3 text-muted-foreground">No files found for this version.</p>
        )}
      </PopoverContent>
    </Popover>
  );
}
