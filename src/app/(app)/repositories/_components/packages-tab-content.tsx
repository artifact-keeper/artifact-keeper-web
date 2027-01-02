"use client";

import { useState, useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Search,
  Package as PackageIcon,
  ArrowLeft,
  Loader2,
  Tag,
  ArrowDownToLine,
  FolderTree,
  GitBranch,
  FileJson,
  ExternalLink,
} from "lucide-react";

import { packagesApi } from "@/lib/api/packages";
import { PackageInstallCommand } from "@/components/package/install-command";
import { formatPackageDownloads, formatVersionLabel } from "@/lib/package-display";
import { formatBytes, formatDate } from "@/lib/utils";
import type { Package, PackageVersion } from "@/types/packages";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { PackageFileTree } from "@/components/package/file-tree";
import { repositoryRelativeTreePath } from "@/lib/package-files";
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
} from "@/components/ui/resizable";
import { FileViewer } from "@/components/package/file-viewer";
import { useFormatHandlers } from "@/hooks/use-format-handlers";
import { formatRouteDownloadPathFor } from "@/lib/artifact-download";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { TreeNode } from "@/types/tree";
import { PackageDependencies } from "./package-dependencies";
import { PackageMetadataViewer } from "./package-metadata-viewer";
import { McpServerGallery } from "./mcp-server-gallery";
import { isMcpFormat } from "@/lib/mcp/format";
import { SafeText } from "@/components/common/safe-text";
import { ListError } from "@/components/common/list-error";

interface PackagesTabContentProps {
  repositoryKey: string;
  repositoryFormat: string;
  /** Repository type; the MCP gallery picks its empty state from it. */
  repositoryType?: string;
}

export function PackagesTabContent(props: PackagesTabContentProps) {
  // An MCP repository's catalog is its servers: the package rows carry no
  // server.json, so the gallery reads the registry API instead.
  if (isMcpFormat(props.repositoryFormat)) {
    return <McpServerGallery repositoryKey={props.repositoryKey} repositoryType={props.repositoryType} />;
  }
  return <CatalogPackagesTab {...props} />;
}

function CatalogPackagesTab({
  repositoryKey,
  repositoryFormat,
  repositoryType,
}: PackagesTabContentProps) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [selectedPackageId, setSelectedPackageId] = useState<string | null>(null);

  // Fetch packages for this repository
  const { data: packagesData, isLoading: packagesLoading, error: packagesError, refetch: refetchPackages } = useQuery({
    queryKey: ["repo-packages", repositoryKey, search, page, pageSize],
    queryFn: () =>
      packagesApi.list({
        repository_key: repositoryKey,
        search: search || undefined,
        page,
        per_page: pageSize,
      }),
  });

  const packages = packagesData?.items ?? [];

  // Fetch selected package detail. The repository key is passed as
  // virtual-repo context so a package reached from a virtual repository
  // reports the virtual key instead of the owning member's; the backend
  // ignores it for non-virtual keys (artifact-keeper#3532).
  const { data: packageDetail } = useQuery({
    queryKey: ["package-detail", selectedPackageId, repositoryKey],
    queryFn: () =>
      packagesApi.get(selectedPackageId!, { repository_key: repositoryKey }),
    enabled: !!selectedPackageId,
  });

  // Fetch versions for selected package
  const { data: packageVersions, isLoading: versionsLoading, error: versionsError, refetch: refetchVersions } = useQuery({
    queryKey: ["package-versions", selectedPackageId],
    queryFn: () => packagesApi.getVersions(selectedPackageId!),
    enabled: !!selectedPackageId,
  });

  const selectedPkg = packageDetail ?? packages.find((p) => p.id === selectedPackageId) ?? null;

  const handleSelectPackage = useCallback((pkg: Package) => {
    setSelectedPackageId(pkg.id);
  }, []);

  const handleBack = useCallback(() => {
    setSelectedPackageId(null);
  }, []);

  // --- Detail view ---
  if (selectedPackageId && selectedPkg) {
    return (
      <PackageDetailView
        pkg={selectedPkg}
        versions={packageVersions ?? []}
        versionsLoading={versionsLoading}
        versionsError={versionsError}
        onRetryVersions={refetchVersions}
        repositoryKey={repositoryKey}
        repositoryFormat={repositoryFormat}
        repositoryType={repositoryType}
        onBack={handleBack}
      />
    );
  }

  // --- List view ---
  const columns: DataTableColumn<Package>[] = [
    {
      id: "name",
      header: "Name",
      accessor: (p) => p.name,
      sortable: true,
      cell: (p) => (
        <button
          className="flex items-center gap-2 text-sm font-medium text-primary hover:underline"
          onClick={(e) => {
            e.stopPropagation();
            handleSelectPackage(p);
          }}
        >
          <PackageIcon className="size-4 text-muted-foreground" />
          {p.name}
        </button>
      ),
    },
    {
      id: "version",
      header: "Latest Version",
      accessor: (p) => p.version ?? "",
      cell: (p) =>
        p.version ? (
          <Badge variant="outline" className="text-xs font-normal font-mono">
            {p.version}
          </Badge>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        ),
    },
    {
      id: "downloads",
      header: "Downloads",
      accessor: (p) => p.download_count,
      sortable: true,
      cell: (p) => (
        <span className="text-sm text-muted-foreground flex items-center gap-1">
          <ArrowDownToLine className="size-3" />
          {formatPackageDownloads(p.download_count) ?? "--"}
        </span>
      ),
    },
    {
      id: "size",
      header: "Size",
      accessor: (p) => p.size_bytes,
      sortable: true,
      cell: (p) => (
        <span className="text-sm text-muted-foreground">
          {p.size_bytes ? formatBytes(p.size_bytes) : "-"}
        </span>
      ),
    },
    {
      id: "updated",
      header: "Updated",
      accessor: (p) => p.updated_at,
      sortable: true,
      cell: (p) => (
        <span className="text-sm text-muted-foreground">
          {formatDate(p.updated_at)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="relative max-w-sm flex-1">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <Input
            placeholder="Search packages..."
            className="pl-8"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>
      </div>

      <DataTable
        columns={columns}
        data={packages}
        total={packagesData?.pagination?.total}
        page={page}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={(s) => {
          setPageSize(s);
          setPage(1);
        }}
        loading={packagesLoading}
        error={packagesError}
        onRetry={refetchPackages}
        emptyMessage="No packages in this repository yet."
        rowKey={(p) => p.id}
        onRowClick={handleSelectPackage}
      />
    </div>
  );
}

// --- Package Detail View (drill-down) ---

function packageHomepage(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value.trim())) return;
  try {
    const url = new URL(value);
    if (!url.username && !url.password) return url.href;
  } catch {
    // Malformed package metadata should not prevent the overview from loading.
  }
}

function PackageDetailView({
  pkg,
  versions,
  versionsLoading,
  versionsError,
  onRetryVersions,
  repositoryKey,
  repositoryFormat,
  repositoryType,
  onBack,
}: {
  pkg: Package;
  versions: PackageVersion[];
  versionsLoading: boolean;
  versionsError: unknown;
  onRetryVersions: () => unknown;
  repositoryKey: string;
  repositoryFormat: string;
  repositoryType?: string;
  onBack: () => void;
}) {
  const [selectedFile, setSelectedFile] = useState<TreeNode | null>(null);
  const { data: formatHandlers } = useFormatHandlers();
  // Hidden when the backend has no observed count (#1085).
  const downloads = formatPackageDownloads(pkg.download_count);
  const meta = pkg.metadata;
  const license = typeof meta?.license === "string" ? meta.license : undefined;
  const author = typeof meta?.author === "string" ? meta.author : undefined;
  const homepage = packageHomepage(meta?.homepage_url);

  return (
    <div className="space-y-6">
      {/* Back button + header */}
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="sm" onClick={onBack} className="gap-1">
          <ArrowLeft className="size-4" />
          Back
        </Button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="text-lg font-semibold truncate">{pkg.name}</h3>
            <Badge variant="secondary" className="text-xs">
              {repositoryFormat.toUpperCase()}
            </Badge>
          </div>
          {pkg.version && (
            <p className="text-sm text-muted-foreground mt-0.5">
              Latest: {formatVersionLabel(pkg.version, repositoryFormat)}
            </p>
          )}
        </div>
      </div>

      {pkg.description && (
        <SafeText as="p" className="text-sm text-muted-foreground" value={pkg.description} />
      )}

      {/* Sub-tabs */}
      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="versions">
            Versions{versions.length > 0 ? ` (${versions.length})` : ""}
          </TabsTrigger>
          <TabsTrigger value="files" className="gap-1">
            <FolderTree className="size-3.5" />
            Files
          </TabsTrigger>
          <TabsTrigger value="dependencies" className="gap-1">
            <GitBranch className="size-3.5" />
            Dependencies
          </TabsTrigger>
          <TabsTrigger value="metadata" className="gap-1">
            <FileJson className="size-3.5" />
            Metadata
          </TabsTrigger>
        </TabsList>

        {/* Overview */}
        <TabsContent value="overview" className="mt-4 space-y-6">
          {/* Install command */}
          <div>
            <h4 className="text-sm font-medium mb-2">Install</h4>
            <PackageInstallCommand
              packageName={pkg.name}
              version={pkg.version}
              format={repositoryFormat}
              repositoryKey={repositoryKey}
            />
          </div>

          {/* Metadata grid */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h4 className="text-sm font-medium">Details</h4>
              {homepage && (
                <a
                  href={homepage}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
                >
                  Homepage
                  <ExternalLink aria-hidden="true" className="size-3.5" />
                </a>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <MetadataItem label="Format" value={repositoryFormat} />
              <MetadataItem label="Repository" value={pkg.repository_key} />
              <MetadataItem
                label="Size"
                value={pkg.size_bytes ? formatBytes(pkg.size_bytes) : "--"}
              />
              {downloads && (
                <MetadataItem
                  label="Downloads"
                  value={downloads}
                />
              )}
              {license && <MetadataItem label="License" value={license} />}
              {author && <MetadataItem label="Author" value={author} />}
              <MetadataItem label="Created" value={formatDate(pkg.created_at)} />
              <MetadataItem label="Updated" value={formatDate(pkg.updated_at)} />
            </div>
          </div>
        </TabsContent>

        {/* Versions */}
        <TabsContent value="versions" className="mt-4">
          {versionsLoading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          ) : versionsError && versions.length === 0 ? (
            <ListError error={versionsError} onRetry={onRetryVersions} />
          ) : versions.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <Tag className="size-8 text-muted-foreground/40 mb-2" />
              <p className="text-sm text-muted-foreground">
                No version information available
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Version</TableHead>
                  <TableHead className="text-right">Size</TableHead>
                  <TableHead className="text-right">Downloads</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {versions.map((v) => (
                  <TableRow key={v.version}>
                    <TableCell>
                      <span className="font-medium font-mono text-xs">
                        {v.version}
                      </span>
                    </TableCell>
                    <TableCell className="text-right text-muted-foreground">
                      {v.size_bytes ? formatBytes(v.size_bytes) : "--"}
                    </TableCell>
                    <TableCell className="text-right text-muted-foreground">
                      {formatPackageDownloads(v.download_count) ?? "--"}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDate(v.created_at)}
                    </TableCell>
                    <TableCell>
                      <PackageInstallCommand
                        packageName={pkg.name}
                        version={v.version}
                        format={repositoryFormat}
                        repositoryKey={repositoryKey}
                        display="copy"
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </TabsContent>

        {/* Files */}
        <TabsContent value="files" className="mt-4">
          {selectedFile ? (
            <ResizablePanelGroup
              orientation="horizontal"
              className="border rounded-lg overflow-hidden"
              style={{ height: "calc(100vh - 20rem)" }}
            >
              <ResizablePanel defaultSize="35%" minSize="20%" maxSize="50%">
                <ScrollArea className="h-full">
                  <PackageFileTree
                    repositoryKey={repositoryKey}
                    format={repositoryFormat}
                    packageName={pkg.name}
                    onFileSelect={setSelectedFile}
                    selectedPath={selectedFile.path}
                  />
                </ScrollArea>
              </ResizablePanel>
              <ResizableHandle withHandle />
              <ResizablePanel defaultSize="65%" minSize="40%">
                <FileViewer
                  repositoryKey={repositoryKey}
                  filePath={repositoryRelativeTreePath(repositoryKey, selectedFile.path)}
                  downloadPath={formatRouteDownloadPathFor(
                    { key: repositoryKey, format: repositoryFormat, repo_type: repositoryType },
                    repositoryRelativeTreePath(repositoryKey, selectedFile.path),
                    formatHandlers,
                  )}
                  fileName={selectedFile.name}
                  fileSize={selectedFile.metadata?.artifact?.size_bytes}
                  onClose={() => setSelectedFile(null)}
                />
              </ResizablePanel>
            </ResizablePanelGroup>
          ) : (
            <PackageFileTree
              repositoryKey={repositoryKey}
              format={repositoryFormat}
              packageName={pkg.name}
              onFileSelect={setSelectedFile}
            />
          )}
        </TabsContent>

        {/* Dependencies */}
        <TabsContent value="dependencies" className="mt-4">
          <PackageDependencies
            format={repositoryFormat}
            metadata={meta}
          />
        </TabsContent>

        {/* Metadata */}
        <TabsContent value="metadata" className="mt-4">
          <PackageMetadataViewer
            format={repositoryFormat}
            metadata={meta}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function MetadataItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-muted/50 p-2.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-medium mt-0.5 truncate">{value}</p>
    </div>
  );
}
