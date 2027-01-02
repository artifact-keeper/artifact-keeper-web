"use client";

import { useDocumentTitle } from "@/hooks/use-document-title";

import { Suspense, useState, useCallback, useEffect } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  SearchIcon,
  LayoutGrid,
  LayoutList,
  Package as PackageIcon,
  ChevronLeft,
  ChevronRight,
  Loader2,
  ExternalLink,
  ArrowDownToLine,
  Tag,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
} from "@/components/ui/resizable";
import { useIsMobile } from "@/hooks/use-mobile";
import { useRepositories } from "@/hooks/use-repositories";
import { packagesApi } from "@/lib/api/packages";
import { FORMAT_OPTIONS } from "@/lib/package-utils";
import { PackageInstallCommand } from "@/components/package/install-command";
import { comparePackageDownloads, formatPackageDownloads, formatVersionLabel } from "@/lib/package-display";
import { formatBytes as formatBytesUtil, formatDate, isSafeUrl } from "@/lib/utils";
import type {
  Package,
  PackageVersion,
} from "@/types/packages";
import type { Repository } from "@/types";
import { SafeText } from "@/components/common/safe-text";
import { ListError } from "@/components/common/list-error";

// ---- Helpers ----

function formatBytes(bytes: number | undefined): string {
  if (!bytes) return "--";
  return formatBytesUtil(bytes);
}

/**
 * Detail-page href that carries the listing row's repository key as
 * virtual-repo context. A virtual repository aggregates its members and its
 * rows report the virtual key, so the detail lookup needs the same key to
 * report it too instead of the owning member's (artifact-keeper#3532).
 */
function packageDetailHref(pkg: Package): string {
  return `/packages/${pkg.id}?repository_key=${encodeURIComponent(pkg.repository_key)}`;
}

type SortBy = "name" | "downloads" | "updated";
type ViewMode = "list" | "grid";

// ---- Package List Item ----

function PackageListItem({
  pkg,
  isSelected,
  onClick,
  viewMode,
}: {
  pkg: Package;
  isSelected: boolean;
  onClick: () => void;
  viewMode: ViewMode;
}) {
  if (viewMode === "grid") {
    return (
      <div
        className={`cursor-pointer rounded-lg border p-4 transition-all ${
          isSelected
            ? "border-primary bg-primary/5 ring-1 ring-primary/20"
            : "hover:bg-muted/50"
        }`}
        role="button"
        tabIndex={0}
        onClick={onClick}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onClick();
          }
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <Link
              href={packageDetailHref(pkg)}
              className="font-medium text-sm truncate hover:underline"
              onClick={(e) => e.stopPropagation()}
            >
              {pkg.name}
            </Link>
            <div className="flex items-center gap-2 mt-1">
              <Badge variant="secondary" className="text-xs">
                {pkg.format}
              </Badge>
              {pkg.version && (
                <span className="text-xs text-muted-foreground">
                  {formatVersionLabel(pkg.version, pkg.format)}
                </span>
              )}
            </div>
          </div>
        </div>
        {pkg.description && (
          <SafeText as="p" className="text-xs text-muted-foreground mt-2 line-clamp-2" value={pkg.description} />
        )}
        {formatPackageDownloads(pkg.download_count) && (
          <div className="flex items-center gap-3 mt-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <ArrowDownToLine className="size-3" />
              {formatPackageDownloads(pkg.download_count)}
            </span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className={`cursor-pointer rounded-lg px-3 py-2.5 transition-all ${
        isSelected
          ? "bg-primary/5 border-l-2 border-primary"
          : "hover:bg-muted/50 border-l-2 border-transparent"
      }`}
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <Link
          href={packageDetailHref(pkg)}
          className="font-medium text-sm truncate hover:underline"
          onClick={(e) => e.stopPropagation()}
        >
          {pkg.name}
        </Link>
        <Badge variant="secondary" className="text-xs shrink-0">
          {pkg.format}
        </Badge>
      </div>
      <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground">
        {pkg.version && <span>{formatVersionLabel(pkg.version, pkg.format)}</span>}
        {formatPackageDownloads(pkg.download_count) && (
          <span>{formatPackageDownloads(pkg.download_count)} downloads</span>
        )}
      </div>
    </div>
  );
}

// ---- Package Detail Panel ----

function PackageDetailPanel({
  pkg,
  versions,
  isLoadingDetail,
}: {
  pkg: Package;
  versions: PackageVersion[];
  isLoadingDetail: boolean;
}) {
  // Hidden when the backend has no observed count (#1085).
  const downloads = formatPackageDownloads(pkg.download_count);
  const license = (pkg.metadata as Record<string, unknown> | undefined)?.license as string | undefined;
  const author = (pkg.metadata as Record<string, unknown> | undefined)?.author as string | undefined;
  const homepageUrl = (pkg.metadata as Record<string, unknown> | undefined)?.homepage_url as string | undefined;

  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="p-6 border-b">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold truncate">{pkg.name}</h2>
              <Badge variant="secondary">{pkg.format}</Badge>
            </div>
            {pkg.version && (
              <p className="text-sm text-muted-foreground mt-0.5">
                Latest: {formatVersionLabel(pkg.version, pkg.format)}
              </p>
            )}
            {pkg.description && (
              <SafeText as="p" className="text-sm text-muted-foreground mt-2 line-clamp-3" value={pkg.description} />
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {homepageUrl && isSafeUrl(homepageUrl) ? (
              <Button variant="outline" size="sm" asChild>
                <a
                  href={homepageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="gap-1.5"
                >
                  <ExternalLink className="size-3.5" />
                  Homepage
                </a>
              </Button>
            ) : homepageUrl ? (
              <span className="text-sm text-muted-foreground">{homepageUrl}</span>
            ) : null}
            <Button variant="outline" size="sm" asChild>
              <Link href={packageDetailHref(pkg)} className="gap-1.5">
                <ExternalLink className="size-3.5" />
                View Details
              </Link>
            </Button>
          </div>
        </div>
      </div>

      {/* Content tabs */}
      <div className="flex-1 overflow-hidden">
        <Tabs defaultValue="overview" className="h-full flex flex-col">
          <div className="px-6 pt-4">
            <TabsList>
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="versions">
                Versions{versions.length > 0 ? ` (${versions.length})` : ""}
              </TabsTrigger>
            </TabsList>
          </div>

          {/* Overview Tab */}
          <TabsContent value="overview" className="flex-1 overflow-auto px-6 py-4">
            <div className="space-y-6">
              {/* Install command */}
              <div>
                <h3 className="text-sm font-medium mb-2">Install</h3>
                <PackageInstallCommand
                  packageName={pkg.name}
                  version={pkg.version}
                  format={pkg.format}
                  repositoryKey={pkg.repository_key}
                />
              </div>

              {/* Metadata grid */}
              <div>
                <h3 className="text-sm font-medium mb-2">Details</h3>
                <div className="grid grid-cols-2 gap-3">
                  <MetadataItem label="Format" value={pkg.format} />
                  <MetadataItem label="Repository" value={pkg.repository_key} />
                  <MetadataItem
                    label="Size"
                    value={formatBytes(pkg.size_bytes)}
                  />
                  {downloads && (
                    <MetadataItem label="Downloads" value={downloads} />
                  )}
                  {license && (
                    <MetadataItem label="License" value={license} />
                  )}
                  {author && (
                    <MetadataItem label="Author" value={author} />
                  )}
                  <MetadataItem
                    label="Created"
                    value={formatDate(pkg.created_at)}
                  />
                  <MetadataItem
                    label="Updated"
                    value={formatDate(pkg.updated_at)}
                  />
                </div>
              </div>
            </div>
          </TabsContent>

          {/* Versions Tab */}
          <TabsContent
            value="versions"
            className="flex-1 overflow-auto px-6 py-4"
          >
            {isLoadingDetail ? (
              <div className="flex items-center justify-center py-12">
                <Loader2 className="size-5 animate-spin text-muted-foreground" />
              </div>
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
                        {formatBytes(v.size_bytes)}
                      </TableCell>
                      <TableCell className="text-right text-muted-foreground">
                        {formatPackageDownloads(v.download_count) ?? "-"}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {formatDate(v.created_at)}
                      </TableCell>
                      <TableCell>
                        <PackageInstallCommand
                          packageName={pkg.name}
                          version={v.version}
                          format={pkg.format}
                          repositoryKey={pkg.repository_key}
                          display="copy"
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </TabsContent>
        </Tabs>
      </div>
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

// ---- Main Packages Page ----

export default function PackagesPage() {
  useDocumentTitle("Packages");
  return (
    <Suspense fallback={<div className="flex items-center justify-center h-[50vh]"><Loader2 className="size-6 animate-spin text-muted-foreground" /></div>}>
      <PackagesContent />
    </Suspense>
  );
}

function PackagesContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const isMobile = useIsMobile();

  // The URL holds the filters, the selection and the page, so a link into this
  // page (the sidebar, a shared link, a reload) always shows what it says.
  const search = searchParams.get("search") || "";
  const format = searchParams.get("format") || "";
  const repository = searchParams.get("repository") || "";
  const sortBy = (searchParams.get("sort") as SortBy) || "downloads";
  const selectedPackageId = searchParams.get("selected") || null;
  const page = Math.max(1, parseInt(searchParams.get("page") ?? "", 10) || 1);
  const [viewMode, setViewMode] = useState<ViewMode>("list");

  // The text field keeps its own value while typing, because the URL follows
  // a moment later, and takes over a search that came from somewhere else.
  const [searchText, setSearchText] = useState(search);
  const [appliedSearch, setAppliedSearch] = useState(search);
  if (search !== appliedSearch) {
    setAppliedSearch(search);
    setSearchText(search);
  }

  const pageSize = 24;

  // Fetch repositories
  const { data: reposData } = useRepositories({ per_page: 100 });
  const repositories: Repository[] = reposData?.items ?? [];

  // Fetch packages
  const { data: packagesData, isLoading: packagesLoading, error: packagesError, refetch: refetchPackages } = useQuery({
    queryKey: ["packages", search, format, repository, page, pageSize],
    queryFn: () =>
      packagesApi.list({
        page,
        per_page: pageSize,
        search: search || undefined,
        format: format || undefined,
        repository_key: repository || undefined,
      }),
  });

  const packages = packagesData?.items ?? [];
  const totalPages = packagesData?.pagination?.total_pages ?? 0;
  const totalPackages = packagesData?.pagination?.total ?? 0;

  // Sort packages client-side
  const sortedPackages = [...packages].sort((a, b) => {
    switch (sortBy) {
      case "name":
        return a.name.localeCompare(b.name);
      case "downloads":
        return comparePackageDownloads(a.download_count, b.download_count);
      case "updated":
        return (
          new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
        );
      default:
        return 0;
    }
  });

  // Auto-select first package on desktop when none selected (matches repositories/staging)
  const autoSelectedId =
    !isMobile && !selectedPackageId && sortedPackages.length > 0 && !packagesLoading
      ? sortedPackages[0].id
      : null;
  const effectiveSelectedId = selectedPackageId ?? autoSelectedId;

  // Selected package
  const selectedPackage =
    packages.find((p) => p.id === effectiveSelectedId) || null;

  // Fetch package details. The row's repository key travels with the lookup
  // so a package listed under a virtual repository keeps reporting that key.
  const selectedRepositoryKey = selectedPackage?.repository_key;
  const { data: packageDetail, isLoading: detailLoading } = useQuery({
    queryKey: ["package-detail", effectiveSelectedId, selectedRepositoryKey],
    queryFn: () =>
      effectiveSelectedId
        ? packagesApi.get(effectiveSelectedId, {
            repository_key: selectedRepositoryKey,
          })
        : null,
    enabled: !!effectiveSelectedId,
  });

  // Fetch versions
  const { data: packageVersions, isLoading: versionsLoading } = useQuery({
    queryKey: ["package-versions", effectiveSelectedId],
    queryFn: () =>
      effectiveSelectedId ? packagesApi.getVersions(effectiveSelectedId) : null,
    enabled: !!effectiveSelectedId,
  });

  const updateUrl = useCallback((changes: Record<string, string | null>) => {
    // Not `searchParams`: two quick changes must not undo each other.
    const params = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(changes)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    const query = params.toString();
    window.history.replaceState(null, "", query ? `/packages?${query}` : "/packages");
  }, []);

  const goToPage = useCallback(
    (next: number) => updateUrl({ page: next > 1 ? String(next) : null }),
    [updateUrl],
  );

  // A page from the URL can be past the end by now.
  const pastTheEnd = !!packagesData && packages.length === 0 && page > 1;
  useEffect(() => {
    if (pastTheEnd) goToPage(Math.min(page - 1, Math.max(totalPages, 1)));
  }, [pastTheEnd, page, totalPages, goToPage]);

  const handleSelectPackage = useCallback(
    (pkg: Package) => {
      if (isMobile) {
        router.push(packageDetailHref(pkg));
      } else {
        updateUrl({ selected: pkg.id });
      }
    },
    [isMobile, router, updateUrl]
  );

  const handleFilterChange = (changes: Record<string, string | null>) =>
    updateUrl({ ...changes, page: null, selected: null });

  const detailPkg = packageDetail ?? selectedPackage;

  const masterContent = (
    <div className="flex flex-col h-full">
        {/* Header */}
        <div className="p-4 border-b space-y-3">
          <div className="flex items-center justify-between">
            <h1 className="text-lg font-semibold">Packages</h1>
            {!packagesLoading && (
              <span className="text-xs text-muted-foreground">
                {totalPackages} total
              </span>
            )}
          </div>

          {/* Search */}
          <div className="relative">
            <SearchIcon className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              placeholder="Search packages..."
              value={searchText}
              onChange={(e) => {
                setSearchText(e.target.value);
                handleFilterChange({ search: e.target.value });
              }}
              className="pl-8"
            />
          </div>

          {/* Filter row */}
          <div className="flex items-center gap-2 flex-wrap">
            <Select
              value={format || "__all__"}
              onValueChange={(val) => handleFilterChange({ format: val === "__all__" ? null : val })}
            >
              <SelectTrigger className="w-[120px]" size="sm">
                <SelectValue placeholder="Format" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">All formats</SelectItem>
                {FORMAT_OPTIONS.map((f) => (
                  <SelectItem key={f} value={f}>
                    {f}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={repository || "__all__"}
              onValueChange={(val) => handleFilterChange({ repository: val === "__all__" ? null : val })}
            >
              <SelectTrigger className="w-[130px]" size="sm">
                <SelectValue placeholder="Repository" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">All repos</SelectItem>
                {repositories.map((r) => (
                  <SelectItem key={r.id} value={r.key}>
                    {r.key}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={sortBy}
              onValueChange={(val) => updateUrl({ sort: val === "downloads" ? null : val })}
            >
              <SelectTrigger className="w-[120px]" size="sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="downloads">Downloads</SelectItem>
                <SelectItem value="name">Name</SelectItem>
                <SelectItem value="updated">Updated</SelectItem>
              </SelectContent>
            </Select>

            <div className="flex items-center rounded-md border ml-auto">
              <Button
                variant={viewMode === "list" ? "secondary" : "ghost"}
                size="icon-xs"
                onClick={() => setViewMode("list")}
                className="rounded-r-none"
              >
                <LayoutList className="size-3.5" />
              </Button>
              <Button
                variant={viewMode === "grid" ? "secondary" : "ghost"}
                size="icon-xs"
                onClick={() => setViewMode("grid")}
                className="rounded-l-none"
              >
                <LayoutGrid className="size-3.5" />
              </Button>
            </div>
          </div>
        </div>

        {/* Package list */}
        <ScrollArea className="flex-1">
          <div className={`p-2 ${viewMode === "grid" ? "grid grid-cols-1 gap-2" : "space-y-0.5"}`}>
            {packagesLoading && (
              <div className="flex items-center justify-center py-16">
                <Loader2 className="size-5 animate-spin text-muted-foreground" />
              </div>
            )}

            {!packagesLoading && packagesError && !packagesData && (
              <ListError
                title="Couldn't load the packages"
                error={packagesError}
                onRetry={refetchPackages}
                onPreviousPage={page > 1 ? () => goToPage(page - 1) : undefined}
              />
            )}

            {!packagesLoading && !(packagesError && !packagesData) && sortedPackages.length === 0 && (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <PackageIcon className="size-10 text-muted-foreground/40 mb-3" />
                <p className="text-sm text-muted-foreground">
                  No packages found
                </p>
              </div>
            )}

            {!packagesLoading &&
              sortedPackages.map((pkg) => (
                <PackageListItem
                  key={pkg.id}
                  pkg={pkg}
                  isSelected={effectiveSelectedId === pkg.id}
                  onClick={() => handleSelectPackage(pkg)}
                  viewMode={viewMode}
                />
              ))}
          </div>
        </ScrollArea>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between p-3 border-t">
            <span className="text-xs text-muted-foreground">
              {page} / {totalPages}
            </span>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={page <= 1}
                aria-label="Previous page"
                onClick={() => goToPage(page - 1)}
              >
                <ChevronLeft className="size-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={page >= totalPages}
                aria-label="Next page"
                onClick={() => goToPage(page + 1)}
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>
          </div>
        )}
    </div>
  );

  const detailPanel = !effectiveSelectedId ? (
    <div className="flex flex-col items-center justify-center h-full text-muted-foreground">
      <PackageIcon className="size-12 mb-3 opacity-30" />
      <p className="text-sm font-medium">Select a package</p>
      <p className="text-xs mt-1">
        Choose a package from the list to view details.
      </p>
    </div>
  ) : detailPkg ? (
    <div className="h-full overflow-hidden">
      <PackageDetailPanel
        pkg={detailPkg}
        versions={packageVersions ?? []}
        isLoadingDetail={detailLoading || versionsLoading}
      />
    </div>
  ) : (
    <div className="flex items-center justify-center h-full">
      <Loader2 className="size-6 animate-spin text-muted-foreground" />
    </div>
  );

  // Master-detail layout — matches repositories/staging
  return isMobile ? (
    // Mobile: just the list, clicking navigates to the detail page
    <div
      className="border rounded-lg overflow-hidden"
      style={{ height: "calc(100vh - 8rem)" }}
    >
      {masterContent}
    </div>
  ) : (
    <ResizablePanelGroup
      orientation="horizontal"
      className="border rounded-lg overflow-hidden"
      style={{ height: "calc(100vh - 8rem)" }}
    >
      <ResizablePanel defaultSize="30%" minSize="20%" maxSize="45%">
        {masterContent}
      </ResizablePanel>
      <ResizableHandle withHandle />
      <ResizablePanel defaultSize="70%" minSize="55%">
        {detailPanel}
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}
