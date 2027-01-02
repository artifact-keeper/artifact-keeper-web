// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import React from "react";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const auth = vi.hoisted(() => ({ user: { is_admin: true } }));
vi.mock("@/providers/auth-provider", () => ({ useAuth: () => auth }));

const mockUseQuery = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: unknown) => mockUseQuery(opts),
  useMutation: vi.fn(),
  useQueryClient: vi.fn(),
}));

vi.mock("@/lib/api/security", () => ({
  securityApi: { listArtifactScans: vi.fn() },
}));

vi.mock("@/lib/api/sbom", () => ({
  sbomApi: { getCveHistory: vi.fn() },
}));

vi.mock("@/lib/api/dependency-track", () => ({
  dtApi: {},
}));

vi.mock("@/lib/error-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/error-utils")>()),
  mutationErrorToast: () => () => {},
}));

vi.mock("lucide-react", () => {
  const icon = () => null;
  return {
    AlertCircle: icon,
    RotateCcw: icon,
    ShieldAlert: icon,
    ShieldCheck: icon,
    AlertTriangle: icon,
    Clock: icon,
    ChevronDown: icon,
    CheckCircle2: icon,
    XCircle: icon,
    Eye: icon,
    Link2: icon,
    Link2Off: icon,
    Activity: icon,
    // Scan-type glyphs, pulled in via ScanTypeBadge (#858).
    Boxes: icon,
    BrainCircuit: icon,
    Bug: icon,
    ClipboardCheck: icon,
    Container: icon,
    FolderSearch: icon,
    Plug: icon,
    Scale: icon,
    ScanLine: icon,
    Server: icon,
    Upload: icon,
  };
});

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...rest }: React.ComponentProps<"button">) => (
    <button {...rest}>{children}</button>
  ),
}));

vi.mock("@/components/ui/badge", () => ({
  // Spreads the remaining props so `title` / `data-testid` survive the stub.
  Badge: ({ children, className, ...rest }: React.ComponentProps<"span">) => (
    <span className={className} {...rest}>
      {children}
    </span>
  ),
}));

vi.mock("@/components/ui/skeleton", () => ({
  Skeleton: ({ className }: { className?: string }) => (
    <div data-testid="skeleton" className={className} />
  ),
}));

vi.mock("@/components/ui/separator", () => ({ Separator: () => <hr /> }));

vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuItem: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

interface DataTableProps<T> {
  data: T[];
  rowKey: (r: T) => string;
  columns: {
    id: string;
    header: React.ReactNode;
    cell?: (r: T) => React.ReactNode;
    accessor?: (r: T) => unknown;
  }[];
  emptyMessage?: string;
}

vi.mock("@/components/common/data-table", () => ({
  DataTable: <T,>({ data, rowKey, columns, emptyMessage }: DataTableProps<T>) =>
    data.length === 0 ? (
      <div>{emptyMessage}</div>
    ) : (
      <table>
        <tbody>
          {data.map((row) => {
            // Invoke accessor for sortable columns to exercise the lambda
            // (the real DataTable calls accessor for sort/filter).
            for (const c of columns) c.accessor?.(row);
            return (
              <tr key={rowKey(row)} data-testid={`row-${rowKey(row)}`}>
                {columns.map((c) => (
                  <td key={c.id}>{c.cell ? c.cell(row) : null}</td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    ),
}));

vi.mock("@/components/common/vuln-id-link", () => ({
  VulnIdLink: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));

// ---------------------------------------------------------------------------
// Component under test
// ---------------------------------------------------------------------------

import { ArtifactScansSection } from "../artifact-scans-section";

describe("ArtifactScansSection (#368)", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it("renders the empty state when no scans have been run", () => {
    mockUseQuery.mockReturnValue({
      data: { items: [], total: 0 },
      isLoading: false,
      isError: false,
    });
    render(<ArtifactScansSection artifactId="a1" />);
    expect(
      screen.getByText(/No security scans have been run/i),
    ).toBeDefined();
  });

  it("shows the default 'trigger a scan' guidance when analyzable (absent prop)", () => {
    mockUseQuery.mockReturnValue({
      data: { items: [], total: 0 },
      isLoading: false,
      isError: false,
    });
    render(<ArtifactScansSection artifactId="a1" />);
    expect(
      screen.getByText(/Trigger a scan from the artifact actions menu/i),
    ).toBeDefined();
  });

  it("does not send a user without admin rights to a menu that has no scan action (#1476)", () => {
    mockUseQuery.mockReturnValue({
      data: { items: [], total: 0 },
      isLoading: false,
      isError: false,
    });
    auth.user.is_admin = false;
    render(<ArtifactScansSection artifactId="a1" />);
    auth.user.is_admin = true;
    expect(screen.getByText("An administrator can start a security scan.")).toBeDefined();
    expect(screen.queryByText(/artifact actions menu/i)).toBeNull();
  });

  it("shows the honest 'cannot be scanned' guidance for non-analyzable artifacts (#2292)", () => {
    mockUseQuery.mockReturnValue({
      data: { items: [], total: 0 },
      isLoading: false,
      isError: false,
    });
    render(<ArtifactScansSection artifactId="a1" analyzable={false} />);
    // #3344: pin the exact new headline. Both this AND the pre-#3344
    // headline ("This artifact cannot be scanned.") match a loose
    // /cannot be scanned/i, so assert the full "on demand" phrasing to
    // catch a silent revert of the headline copy.
    expect(
      screen.getByText(/cannot be scanned on demand/i),
    ).toBeDefined();
    // #3344 (finding 4): the subtext renders only the second sentence of
    // ANALYZABLE_DISABLED_REASON (the headline already states the
    // limitation) — pin that scan-on-proxy specific wording.
    expect(
      screen.getByText(
        /can be scanned at download time when scan-on-proxy is enabled/i,
      ),
    ).toBeDefined();
    // Must not have regressed to the pre-#3344 blanket claim that scanning
    // (not just SBOM generation) is hosted-only — that's false for
    // PyPI/npm/Docker proxy repos with scan-on-proxy enabled.
    expect(
      screen.queryByText(/SBOM and scanning are available only/i),
    ).toBeNull();
    // Must NOT tell the user to trigger a scan they cannot run.
    expect(
      screen.queryByText(/Trigger a scan from the artifact actions menu/i),
    ).toBeNull();
  });

  it("renders a skeleton while loading", () => {
    mockUseQuery.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
    });
    render(<ArtifactScansSection artifactId="a1" />);
    expect(screen.getByTestId("skeleton")).toBeDefined();
  });

  it("renders an error banner when listArtifactScans fails", () => {
    mockUseQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error("Network down"),
    });
    render(<ArtifactScansSection artifactId="a1" />);
    expect(screen.getByText(/Could not load scan results/i)).toBeDefined();
    expect(screen.getByText(/Network down/i)).toBeDefined();
  });

  it("renders a row per scan with severity badges and a link to per-scan findings", () => {
    mockUseQuery.mockReturnValue({
      data: {
        items: [
          {
            id: "scan-1",
            artifact_id: "a1",
            artifact_name: "lib.jar",
            artifact_version: "1.0",
            repository_id: "r1",
            scan_type: "trivy",
            status: "completed",
            findings_count: 5,
            critical_count: 1,
            high_count: 2,
            medium_count: 1,
            low_count: 1,
            info_count: 0,
            scanner_version: "0.45.0",
            error_message: null,
            started_at: "2026-05-01T00:00:00Z",
            completed_at: "2026-05-01T00:01:00Z",
            created_at: "2026-05-01T00:00:00Z",
          },
        ],
        total: 1,
      },
      isLoading: false,
      isError: false,
    });
    render(<ArtifactScansSection artifactId="a1" />);

    expect(screen.getByTestId("row-scan-1")).toBeDefined();
    expect(screen.getByText(/1 crit/i)).toBeDefined();
    expect(screen.getByText(/2 high/i)).toBeDefined();
    const link = screen.getByText(/View findings/i).closest("a") as HTMLAnchorElement;
    expect(link).toBeDefined();
    expect(link.getAttribute("href")).toBe("/security/scans/scan-1");
  });

  it("links a reused row to its own copy, not just the source's id", () => {
    mockUseQuery.mockReturnValue({
      data: {
        items: [
          {
            id: "source-scan",
            is_reused: true,
            source_scan_id: "source-scan",
            artifact_id: "copy-artifact",
            artifact_name: "lib.jar",
            artifact_version: "1.0",
            repository_id: "prod",
            scan_type: "trivy",
            status: "completed",
            findings_count: 1,
            critical_count: 0,
            high_count: 1,
            medium_count: 0,
            low_count: 0,
            info_count: 0,
            scanner_version: null,
            error_message: null,
            started_at: "2026-05-01T00:00:00Z",
            completed_at: "2026-05-01T00:01:00Z",
            created_at: "2026-05-01T00:00:00Z",
          },
        ],
        total: 1,
      },
      isLoading: false,
      isError: false,
    });
    render(<ArtifactScansSection artifactId="copy-artifact" />);
    const link = screen.getByText(/View findings/i).closest("a") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe(
      "/security/scans/source-scan?artifact_id=copy-artifact&repository_id=prod",
    );
  });

  it("shows a not-cataloged scan as not assessed, never as zero findings (#4154)", () => {
    mockUseQuery.mockReturnValue({
      data: {
        items: [
          {
            id: "scan-nc",
            artifact_id: "a1",
            artifact_name: "pkg.conda",
            artifact_version: "1.0",
            repository_id: "r1",
            scan_type: "grype",
            status: "completed",
            findings_count: 0,
            critical_count: 0,
            high_count: 0,
            medium_count: 0,
            low_count: 0,
            info_count: 0,
            scanner_version: null,
            error_message: null,
            started_at: null,
            completed_at: "2026-05-01T00:01:00Z",
            created_at: "2026-05-01T00:00:00Z",
            scan_completeness: "not_cataloged",
            scan_completeness_reason: "grype cataloged no packages",
          },
        ],
        total: 1,
      },
      isLoading: false,
      isError: false,
    });
    render(<ArtifactScansSection artifactId="a1" />);
    expect(screen.getByText("not cataloged").getAttribute("title")).toBe("grype cataloged no packages");
    expect(screen.getByText("not assessed")).toBeDefined();
  });

  it.each(["failed", "error", "running", "pending", "not_applicable"])(
    "never shows zero findings for a scan with status %s (#1533)",
    (status) => {
      mockUseQuery.mockReturnValue({
        data: {
          items: [
            {
              id: "s1",
              artifact_id: "a1",
              repository_id: "r1",
              scan_type: "grype",
              status,
              findings_count: 0,
              critical_count: 0,
              high_count: 0,
              medium_count: 0,
              low_count: 0,
              info_count: 0,
              created_at: "2026-05-01T00:00:00Z",
            },
          ],
          total: 1,
        },
        isLoading: false,
        isError: false,
      });
      render(<ArtifactScansSection artifactId="a1" />);
      expect(screen.getByText("not assessed")).toBeDefined();
      expect(screen.queryByText("0")).toBeNull();
    },
  );

  it("hides crit/high pills when those counts are zero", () => {
    mockUseQuery.mockReturnValue({
      data: {
        items: [
          {
            id: "scan-2",
            artifact_id: "a1",
            artifact_name: null,
            artifact_version: null,
            repository_id: "r1",
            scan_type: "trivy",
            status: "completed",
            findings_count: 1,
            critical_count: 0,
            high_count: 0,
            medium_count: 0,
            low_count: 1,
            info_count: 0,
            scanner_version: null,
            error_message: null,
            started_at: null,
            completed_at: null,
            created_at: "2026-05-01T00:00:00Z",
          },
        ],
        total: 1,
      },
      isLoading: false,
      isError: false,
    });
    render(<ArtifactScansSection artifactId="a1" />);
    expect(screen.queryByText(/crit/i)).toBeNull();
    expect(screen.queryByText(/high/i)).toBeNull();
  });

  it("labels an external scan type instead of printing it raw (#858)", () => {
    mockUseQuery.mockReturnValue({
      data: {
        items: [
          {
            id: "scan-3",
            artifact_id: "a1",
            artifact_name: "lib.jar",
            artifact_version: "1.0",
            repository_id: "r1",
            scan_type: "external",
            status: "completed",
            findings_count: 0,
            critical_count: 0,
            high_count: 0,
            medium_count: 0,
            low_count: 0,
            info_count: 0,
            scanner_version: "acme-4.2",
            error_message: null,
            started_at: null,
            completed_at: null,
            created_at: "2026-05-01T00:00:00Z",
          },
        ],
        total: 1,
      },
      isLoading: false,
      isError: false,
    });
    render(<ArtifactScansSection artifactId="a1" />);
    const badge = screen.getByTestId("scan-type-badge");
    expect(badge.textContent).toContain("External");
    expect(badge.getAttribute("title")).toContain("acme-4.2");
  });

  it("calls listArtifactScans with the supplied artifactId (#368)", async () => {
    let capturedKey: unknown;
    let capturedFn: (() => Promise<unknown>) | undefined;
    mockUseQuery.mockImplementation(
      (opts: { queryKey: unknown[]; queryFn: () => Promise<unknown> }) => {
        capturedKey = opts.queryKey;
        capturedFn = opts.queryFn;
        return { data: { items: [], total: 0 }, isLoading: false, isError: false };
      },
    );
    const security = (await import("@/lib/api/security")).securityApi;
    (security.listArtifactScans as ReturnType<typeof vi.fn>).mockResolvedValue({
      items: [],
      total: 0,
    });
    render(<ArtifactScansSection artifactId="a1" />);
    expect(capturedKey).toEqual(["security", "artifact-scans", "a1", 1]);
    // Invoke the queryFn so coverage hits the SDK call line, and verify
    // the artifactId is forwarded.
    await capturedFn?.();
    expect(security.listArtifactScans).toHaveBeenCalledWith("a1", {
      page: 1,
      per_page: 20,
    });
  });
});
