// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";
import React from "react";

import type { Artifact } from "@/types";
import type { CveHistoryEntry } from "@/types/sbom";
import { ANALYZABLE_DISABLED_REASON } from "@/lib/artifact-analyzable";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const auth = vi.hoisted(() => ({ user: { is_admin: true } }));
vi.mock("@/providers/auth-provider", () => ({ useAuth: () => auth }));

const mockUseQuery = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: unknown) => mockUseQuery(opts),
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock("@/lib/api/sbom", () => ({
  sbomApi: { getCveHistory: vi.fn(), updateCveStatus: vi.fn() },
}));

vi.mock("@/lib/api/dependency-track", () => ({
  dtApi: {
    getStatus: vi.fn(),
    listProjects: vi.fn(),
    getProjectMetrics: vi.fn(),
    getProjectFindings: vi.fn(),
    updateAnalysis: vi.fn(),
  },
}));

vi.mock("@/lib/error-utils", () => ({ mutationErrorToast: () => () => {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("lucide-react", () => {
  const icon = () => null;
  return {
    ShieldAlert: icon,
    ShieldCheck: icon,
    ShieldQuestion: icon,
    AlertTriangle: icon,
    Clock: icon,
    ChevronDown: icon,
    CheckCircle2: icon,
    XCircle: icon,
    Eye: icon,
    Link2: icon,
    Link2Off: icon,
    Activity: icon,
  };
});

// Stub out the scans list section — it has its own tests
// (artifact-scans-section.test.tsx) and its own queries; stubbing it here
// keeps this file focused on the CVE-history empty state this task changes.
vi.mock("../artifact-scans-section", () => ({
  ArtifactScansSection: () => <div data-testid="stub-artifact-scans-section" />,
}));

// Same rationale for the proxy verdict panel — it has its own query and its
// own tests (proxy-scan-panel.test.tsx). Here we only assert that it is
// mounted for proxy-cached artifacts and given the right lookup key.
const proxyPanelProps = vi.hoisted(() => vi.fn());
vi.mock("../proxy-scan-panel", () => ({
  ProxyScanPanel: (props: { repositoryKey: string; path: string }) => {
    proxyPanelProps(props);
    return <div data-testid="stub-proxy-scan-panel" />;
  },
}));

vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...rest }: React.ComponentProps<"button">) => (
    <button {...rest}>{children}</button>
  ),
}));

vi.mock("@/components/ui/badge", () => ({
  Badge: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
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

vi.mock("@/components/common/data-table", () => ({
  DataTable: () => <div data-testid="data-table" />,
}));

vi.mock("@/components/common/vuln-id-link", () => ({
  VulnIdLink: ({ id }: { id: string }) => <span>{id}</span>,
}));

// ---------------------------------------------------------------------------
// Component under test
// ---------------------------------------------------------------------------

import { SecurityTabContent } from "../security-tab-content";

function art(overrides: Partial<Artifact> = {}): Artifact {
  return {
    id: "a1",
    repository_key: "npm-remote",
    path: "left-pad/left-pad-1.3.0.tgz",
    name: "left-pad-1.3.0.tgz",
    size_bytes: 1024,
    checksum_sha256: "deadbeef",
    content_type: "application/octet-stream",
    download_count: 0,
    created_at: "2026-06-01T10:00:00Z",
    ...overrides,
  };
}

// Zero CVE history and no Dependency-Track status — drives the `total === 0`
// empty state this task changes, without pulling in the (separately tested)
// DT integration section.
//
// `scanned` drives the artifact-scans query that #883 added: the green
// all-clear needs an actual scan on record, so a test that wants it has to say
// so. Defaulting it to false keeps "never scanned" the state a test falls into
// by accident, which is the safe direction.
function stubEmptyQueries({
  scanned = false,
  scans,
}: { scanned?: boolean; scans?: unknown[] } = {}) {
  mockUseQuery.mockImplementation((opts: { queryKey: unknown[] }) => {
    const key = opts.queryKey[0];
    if (key === "cve-history") return { data: [], isLoading: false };
    if (key === "security" && opts.queryKey[1] === "artifact-scans") {
      return {
        data: { items: scans ?? (scanned ? [{ id: "s1", scan_type: "grype", status: "completed" }] : []) },
        isLoading: false,
      };
    }
    // Everything else — dt-status / dt-projects / dt-project-metrics /
    // dt-project-findings, and the package-analysis key the vendored and
    // install-script roll-ups share — resolves to no data, so neither the DT
    // section nor those roll-ups render.
    return { data: undefined, isLoading: false };
  });
}

describe("SecurityTabContent — CVE empty state (#3344)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stubEmptyQueries();
  });
  afterEach(() => cleanup());

  it("shows the green all-clear for an analyzable artifact that has been scanned", () => {
    stubEmptyQueries({ scanned: true });
    render(<SecurityTabContent artifact={art({ analyzable: true })} />);
    expect(screen.getByTestId("vulns-none-found")).toBeInTheDocument();
    expect(
      screen.getByText(/No vulnerabilities detected for this artifact/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/This reflects the most recent scan/i)).toBeInTheDocument();
    expect(screen.queryByText(/CVE history is not available/i)).toBeNull();
  });

  it("says not cataloged, not clean, when the latest scan cataloged nothing (#4154)", () => {
    stubEmptyQueries({
      scans: [
        { id: "old", scan_type: "grype", status: "completed", created_at: "2026-01-01", scan_completeness: "complete" },
        {
          id: "new",
          scan_type: "grype",
          status: "completed",
          created_at: "2026-02-01",
          scan_completeness: "not_cataloged",
          scan_completeness_reason: "grype cataloged no packages",
        },
      ],
    });
    render(<SecurityTabContent artifact={art({ analyzable: true })} />);
    expect(screen.getByTestId("vulns-not-cataloged")).toBeInTheDocument();
    expect(screen.queryByText(/No vulnerabilities detected/i)).toBeNull();
    expect(screen.getByText(/grype cataloged no packages/)).toBeInTheDocument();
  });

  it("keeps the all-clear once a complete scan supersedes a not-cataloged one", () => {
    stubEmptyQueries({
      scans: [
        { id: "old", scan_type: "grype", status: "completed", created_at: "2026-01-01", scan_completeness: "not_cataloged" },
        { id: "new", scan_type: "grype", status: "completed", created_at: "2026-02-01", scan_completeness: "complete" },
      ],
    });
    render(<SecurityTabContent artifact={art({ analyzable: true })} />);
    expect(screen.getByTestId("vulns-none-found")).toBeInTheDocument();
  });

  it.each([
    ["running", "vulns-scan-running", /still running/i],
    ["pending", "vulns-scan-running", /still running/i],
    ["failed", "vulns-scan-failed", /scan failed/i],
    ["not_applicable", "vulns-not-assessed", /has not been scanned/i],
  ])("withholds the all-clear when the latest scan is %s (#1352)", (status, testId, text) => {
    // A completed scan that does not look for vulnerabilities changes nothing.
    stubEmptyQueries({
      scans: [
        { id: "s1", scan_type: "grype", status, created_at: "2026-02-01" },
        { id: "s2", scan_type: "openscap", status: "completed", created_at: "2026-02-01" },
      ],
    });
    render(<SecurityTabContent artifact={art({ analyzable: true })} />);
    expect(screen.getByTestId(testId)).toHaveTextContent(text);
    expect(screen.queryByText(/No vulnerabilities detected/i)).toBeNull();
  });

  it("gives the all-clear once a completed scan follows a failed one (#1352)", () => {
    stubEmptyQueries({
      scans: [
        { id: "new", scan_type: "grype", status: "completed", created_at: "2026-02-01" },
        { id: "old", scan_type: "grype", status: "failed", created_at: "2026-01-01" },
      ],
    });
    render(<SecurityTabContent artifact={art({ analyzable: true })} />);
    expect(screen.getByTestId("vulns-none-found")).toBeInTheDocument();
  });

  it("withholds the green all-clear from an analyzable artifact nothing has scanned (#883)", () => {
    // Both halves of the evidence are required. This half is #883's rule: an
    // unscanned artifact and a clean one must not share an icon and a colour.
    render(<SecurityTabContent artifact={art({ analyzable: true })} />);
    expect(screen.getByTestId("vulns-not-assessed")).toBeInTheDocument();
    expect(
      screen.queryByText(/No vulnerabilities detected for this artifact/i),
    ).toBeNull();
    expect(
      screen.getByText(/has not been scanned for vulnerabilities/i),
    ).toBeInTheDocument();
  });

  it.each([
    ["nothing has been scanned", []],
    ["the last scan failed", [{ id: "s1", scan_type: "grype", status: "failed", created_at: "2026-02-01" }]],
  ])("sends a user without admin rights to an administrator when %s (#1476)", (_, scans) => {
    stubEmptyQueries({ scans });
    const { unmount } = render(<SecurityTabContent artifact={art({ analyzable: true })} />);
    expect(screen.getByText(/run (a security|the) scan/i)).toBeInTheDocument();
    unmount();

    auth.user.is_admin = false;
    render(<SecurityTabContent artifact={art({ analyzable: true })} />);
    auth.user.is_admin = true;
    expect(screen.getByText(/not a clean result.*An administrator can start/i)).toBeInTheDocument();
    expect(screen.queryByText(/run (a security|the) scan/i)).toBeNull();
  });

  it("does not show a green all-clear for non-analyzable proxy-cached artifacts (#3344)", () => {
    // Even with an artifact-keyed scan on record, proxy content never earns
    // the all-clear here: the scan rows it would be drawn from cannot describe
    // proxy-cached bytes at all.
    stubEmptyQueries({ scanned: true });
    render(<SecurityTabContent artifact={art({ analyzable: false })} />);
    expect(screen.getByTestId("vulns-not-assessed")).toBeInTheDocument();
    // This is the bug this task fixes: a proxy-cached artifact the download
    // gate blocked must never render the "no vulnerabilities" all-clear —
    // its CVE-history total is structurally always zero, so the old
    // unconditional total===0 branch was misleading.
    expect(
      screen.queryByText(/No vulnerabilities detected for this artifact/i),
    ).toBeNull();
    // The neutral replacement state renders instead, with the narrowed
    // disabled-reason copy (proxy-cached artifacts ARE scanned at download
    // time under scan-on-proxy).
    expect(
      screen.getByText(/CVE history is not available for this artifact/i),
    ).toBeInTheDocument();
    expect(screen.getByText(ANALYZABLE_DISABLED_REASON)).toBeInTheDocument();
  });

  it("keeps the green all-clear when analyzable is absent (safe default, older responses)", () => {
    stubEmptyQueries({ scanned: true });
    render(<SecurityTabContent artifact={art()} />);
    expect(
      screen.getByText(/No vulnerabilities detected for this artifact/i),
    ).toBeInTheDocument();
  });
});

describe("SecurityTabContent — severity bar counts open CVEs only (#4338)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => cleanup());

  function cve(overrides: Partial<CveHistoryEntry>): CveHistoryEntry {
    return {
      id: "c",
      artifact_id: "a1",
      sbom_id: null,
      component_id: null,
      scan_result_id: null,
      cve_id: "CVE-2026-0000",
      affected_component: null,
      affected_version: null,
      fixed_version: null,
      severity: "high",
      cvss_score: null,
      cve_published_at: null,
      first_detected_at: "2026-06-01T10:00:00Z",
      last_detected_at: "2026-06-01T10:00:00Z",
      status: "open",
      ...overrides,
    } as CveHistoryEntry;
  }

  it("sizes the bar by open CVEs and tallies the other statuses in the status row", () => {
    // The issue's reproduction after a rescan: one fixed critical, one open
    // critical, one open low, one acknowledged high. Before #4338 the bar
    // counted all four and the critical segment was 50% wide.
    mockUseQuery.mockImplementation((opts: { queryKey: unknown[] }) => {
      if (opts.queryKey[0] === "cve-history") {
        return {
          data: [
            cve({ id: "c1", cve_id: "CVE-2026-0001", severity: "critical", status: "fixed" }),
            cve({ id: "c2", cve_id: "CVE-2026-0002", severity: "critical", status: "open" }),
            cve({ id: "c3", cve_id: "CVE-2026-0003", severity: "low", status: "open" }),
            cve({ id: "c4", cve_id: "CVE-2026-0004", severity: "high", status: "acknowledged" }),
          ],
          isLoading: false,
        };
      }
      return { data: undefined, isLoading: false };
    });
    render(<SecurityTabContent artifact={art({ analyzable: true })} />);

    expect(screen.getByText("Open CVEs by severity")).toBeInTheDocument();
    const critical = screen.getByTitle("critical: 1");
    expect(critical).toHaveStyle({ width: "50%" });
    expect(screen.getByTitle("low: 1")).toHaveStyle({ width: "50%" });
    // No segment for the acknowledged high, and no fixed count in the bar.
    expect(screen.queryByTitle(/^high:/)).toBeNull();
    expect(screen.queryByTitle("critical: 2")).toBeNull();

    // The status row still accounts for every entry in the history.
    const row = (label: string) =>
      screen.getByText(label).parentElement?.querySelector("p.text-lg")?.textContent;
    expect(row("Open")).toBe("2");
    expect(row("Fixed")).toBe("1");
    expect(row("Acknowledged")).toBe("1");
    expect(screen.queryByText("False Positive")).toBeNull();
  });
});

describe("SecurityTabContent — proxy verdict panel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stubEmptyQueries();
  });
  afterEach(() => cleanup());

  it("mounts the proxy verdict panel for proxy-cached artifacts, keyed by cache path", () => {
    // Every artifact-keyed source on this tab is structurally empty for proxy
    // content, so the digest-keyed verdict is the only real answer. Lookup is
    // by cache path — a digest parameter would be a cross-tenant oracle.
    render(<SecurityTabContent artifact={art({ analyzable: false })} />);

    expect(screen.getByTestId("stub-proxy-scan-panel")).toBeInTheDocument();
    expect(proxyPanelProps).toHaveBeenCalledWith({
      repositoryKey: "npm-remote",
      path: "left-pad/left-pad-1.3.0.tgz",
    });
  });

  it("does not mount the proxy verdict panel for hosted artifacts", () => {
    render(<SecurityTabContent artifact={art({ analyzable: true })} />);
    expect(screen.queryByTestId("stub-proxy-scan-panel")).toBeNull();
    expect(proxyPanelProps).not.toHaveBeenCalled();
  });
});
