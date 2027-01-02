// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";

afterEach(() => cleanup());

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockUseQuery = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-repositories");
vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: unknown) => mockUseQuery(opts),
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "scan-1" }),
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/use-document-title", () => ({ useDocumentTitle: () => {} }));
vi.mock("@/lib/api/blast-radius", () => ({ blastRadiusHref: () => "/br" }));

const mockListFindings = vi.fn();
vi.mock("@/lib/api/security", () => ({
  securityApi: {
    getScan: vi.fn(),
    listFindings: (...a: unknown[]) => mockListFindings(...a),
    acknowledgeFinding: vi.fn(),
    revokeAcknowledgment: vi.fn(),
  },
}));

// Native-select stub (this admin-page directory's convention).
vi.mock("@/components/ui/select", () => ({
  Select: ({
    value,
    onValueChange,
    children,
  }: {
    value?: string;
    onValueChange?: (v: string) => void;
    children: React.ReactNode;
  }) => {
    const items: Array<{ value: string; label: string }> = [];
    React.Children.forEach(children, (c) => {
      if (!React.isValidElement(c)) return;
      React.Children.forEach(
        (c as React.ReactElement<{ children?: React.ReactNode }>).props.children,
        (s) => {
          if (React.isValidElement(s) && (s.props as Record<string, unknown>).value) {
            const p = s.props as { value: string; children: React.ReactNode };
            items.push({
              value: p.value,
              label: React.Children.toArray(p.children).join(""),
            });
          }
        },
      );
    });
    return (
      <select
        aria-label="Severity"
        value={value}
        onChange={(e) => onValueChange?.(e.target.value)}
      >
        {items.map((i) => (
          <option key={i.value} value={i.value}>
            {i.label}
          </option>
        ))}
      </select>
    );
  },
  SelectTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => (
    <option value={value}>{children}</option>
  ),
}));

interface DataTableProps<T> {
  data: T[];
  total?: number;
  rowKey?: (r: T) => string;
  columns: {
    id: string;
    cell?: (r: T) => React.ReactNode;
    accessor?: (r: T) => unknown;
  }[];
  emptyMessage?: string;
}

vi.mock("@/components/common/data-table", () => ({
  DataTable: <T,>({ data, total, rowKey, columns, emptyMessage }: DataTableProps<T>) => (
    <div>
      <span data-testid="dt-total">{String(total ?? "")}</span>
      {data.length === 0 ? (
        <div>{emptyMessage}</div>
      ) : (
        data.map((row, i) => {
          // Invoke the accessors the real DataTable calls for sorting.
          for (const c of columns) c.accessor?.(row);
          return (
            <div key={rowKey?.(row) ?? i} data-testid="dt-row">
              {columns.map((c) => (
                <span key={c.id} data-testid={`cell-${c.id}`}>
                  {c.cell ? c.cell(row) : null}
                </span>
              ))}
            </div>
          );
        })
      )}
    </div>
  ),
}));

import SecurityScanDetailPage from "./page";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const SCAN = {
  id: "scan-1",
  artifact_id: "a1",
  artifact_name: "lib.jar",
  artifact_version: "1.0",
  repository_id: "r1",
  scan_type: "external",
  status: "completed",
  findings_count: 3,
  critical_count: 1,
  high_count: 1,
  medium_count: 1,
  low_count: 0,
  info_count: 0,
  scanner_version: "acme-4.2",
  error_message: null,
  started_at: "2026-05-01T00:00:00Z",
  completed_at: "2026-05-01T00:01:00Z",
  created_at: "2026-05-01T00:00:00Z",
};

const FINDING = {
  id: "f1",
  scan_result_id: "scan-1",
  artifact_id: "a1",
  severity: "critical",
  title: "Backdoored xz",
  description: null,
  cve_id: "CVE-2024-3094",
  affected_component: "xz-utils",
  affected_version: "5.6.0",
  fixed_version: "5.6.2",
  source: "acme-scanner",
  source_url: null,
  is_acknowledged: false,
  acknowledged_by: null,
  acknowledged_reason: null,
  acknowledged_at: null,
  created_at: "2026-05-01T00:00:00Z",
};

/** Latest options the findings `useQuery` was called with. */
let findingsQuery: { queryKey: unknown[]; queryFn: () => Promise<unknown> };

function setFindingsResult(result: Record<string, unknown>) {
  mockUseQuery.mockImplementation(
    (opts: { queryKey: unknown[]; queryFn: () => Promise<unknown> }) => {
      if (opts.queryKey?.[1] === "findings") {
        findingsQuery = opts;
        return { isLoading: false, isError: false, ...result };
      }
      return { data: SCAN, isLoading: false, isError: false };
    },
  );
}

describe("SecurityScanDetailPage findings filters (#858)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListFindings.mockResolvedValue({ items: [FINDING], total: 1 });
    setFindingsResult({ data: { items: [FINDING], total: 1 } });
  });

  it("sends no filters until one is set", async () => {
    render(<SecurityScanDetailPage />);
    await findingsQuery.queryFn();
    expect(mockListFindings).toHaveBeenCalledWith("scan-1", {
      page: 1,
      per_page: 50,
      severity: undefined,
      source: undefined,
      cve_id: undefined,
    });
  });

  it("asks the backend for the severity instead of filtering the page locally", async () => {
    render(<SecurityScanDetailPage />);
    fireEvent.change(screen.getByLabelText("Severity"), {
      target: { value: "critical" },
    });
    expect(findingsQuery.queryKey).toEqual([
      "security",
      "findings",
      "scan-1",
      1,
      50,
      "critical",
      undefined,
      undefined,
      undefined,
    ]);
    await findingsQuery.queryFn();
    expect(mockListFindings).toHaveBeenLastCalledWith(
      "scan-1",
      expect.objectContaining({ severity: "critical" }),
    );
  });

  it("forwards the source and CVE filters when the form is submitted", async () => {
    const { container } = render(<SecurityScanDetailPage />);
    fireEvent.change(screen.getByLabelText("Source"), {
      target: { value: "  acme-scanner  " },
    });
    fireEvent.change(screen.getByLabelText("CVE"), {
      target: { value: "CVE-2024-3094" },
    });
    fireEvent.submit(container.querySelector("form")!);
    await findingsQuery.queryFn();
    expect(mockListFindings).toHaveBeenLastCalledWith(
      "scan-1",
      expect.objectContaining({
        source: "acme-scanner",
        cve_id: "CVE-2024-3094",
      }),
    );
  });

  it("does not request until the text filters are submitted", async () => {
    const { container } = render(<SecurityScanDetailPage />);
    fireEvent.change(screen.getByLabelText("Source"), {
      target: { value: "acme-scanner" },
    });
    await findingsQuery.queryFn();
    expect(mockListFindings).toHaveBeenLastCalledWith(
      "scan-1",
      expect.objectContaining({ source: undefined }),
    );
    fireEvent.submit(container.querySelector("form")!);
    await findingsQuery.queryFn();
    expect(mockListFindings).toHaveBeenLastCalledWith(
      "scan-1",
      expect.objectContaining({ source: "acme-scanner" }),
    );
  });

  it("clears every filter at once", async () => {
    const { container } = render(<SecurityScanDetailPage />);
    fireEvent.change(screen.getByLabelText("Severity"), {
      target: { value: "high" },
    });
    fireEvent.change(screen.getByLabelText("CVE"), {
      target: { value: "CVE-2024-3094" },
    });
    fireEvent.submit(container.querySelector("form")!);
    fireEvent.click(screen.getByRole("button", { name: /^clear$/i }));
    await findingsQuery.queryFn();
    expect(mockListFindings).toHaveBeenLastCalledWith("scan-1", {
      page: 1,
      per_page: 50,
      severity: undefined,
      source: undefined,
      cve_id: undefined,
    });
  });

  it("paginates on the backend's filtered total, not the rows on this page", () => {
    setFindingsResult({ data: { items: [FINDING], total: 137 } });
    render(<SecurityScanDetailPage />);
    expect(screen.getByTestId("dt-total")).toHaveTextContent("137");
  });

  it("renders the finding source, where an external scan's vendor lives", () => {
    render(<SecurityScanDetailPage />);
    expect(screen.getByTestId("cell-source")).toHaveTextContent("acme-scanner");
  });

  it("dashes an in-tree finding that carries no source", () => {
    setFindingsResult({
      data: { items: [{ ...FINDING, source: null }], total: 1 },
    });
    render(<SecurityScanDetailPage />);
    expect(screen.getByTestId("cell-source")).toHaveTextContent("-");
  });

  it("labels the scan type instead of printing it raw", () => {
    render(<SecurityScanDetailPage />);
    expect(screen.getByTestId("scan-type-badge")).toHaveTextContent("External");
  });

  it("shows the backend's message when a filter value is rejected", () => {
    setFindingsResult({
      data: undefined,
      isError: true,
      error: {
        code: "VALIDATION_ERROR",
        message:
          'Invalid severity: \'critcal\'. Allowed values: ["critical", "high", "medium", "low", "info"]',
      },
    });
    render(<SecurityScanDetailPage />);
    const alert = screen.getByTestId("findings-error");
    expect(alert).toHaveTextContent(/Invalid severity: 'critcal'/);
    expect(alert).toHaveTextContent(/Allowed values/);
    // A rejected filter must not read as "no findings match".
    expect(screen.queryByTestId("dt-row")).toBeNull();
    expect(screen.queryByTestId("dt-total")).toBeNull();
  });

  it("tells the user the filters excluded everything when nothing matches", () => {
    setFindingsResult({ data: { items: [], total: 0 } });
    render(<SecurityScanDetailPage />);
    expect(screen.getByText(/No findings for this scan/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Severity"), {
      target: { value: "low" },
    });
    expect(screen.getByText(/No findings match these filters/i)).toBeInTheDocument();
  });
});

describe("SecurityScanDetailPage without findings (#1464)", () => {
  it.each([
    ["not_applicable", /does not apply to this artifact, so it checked nothing/i],
    ["running", /still in progress/i],
    ["failed", /did not complete successfully/i],
  ])("explains the empty table of a %s scan", (status, text) => {
    mockUseQuery.mockImplementation((opts: { queryKey: unknown[] }) => ({
      data:
        opts.queryKey?.[1] === "findings"
          ? { items: [], total: 0 }
          : { ...SCAN, status, findings_count: 0 },
      isLoading: false,
      isError: false,
    }));
    render(<SecurityScanDetailPage />);
    expect(screen.getByText(text)).toBeInTheDocument();
    if (status === "not_applicable") {
      expect(screen.getByText("Not applicable")).toBeInTheDocument();
      expect(screen.queryByText(/still in progress/i)).toBeNull();
    }
  });
});

describe("SecurityScanDetailPage vulnerability database (#1254)", () => {
  const DAY = 86_400;
  const DB_SCAN = {
    ...SCAN,
    scan_type: "image",
    vuln_db_version: "trivy-db-v2",
    vuln_db_published_at: "2026-04-01T00:01:00Z",
  };

  function setup(scan: Record<string, unknown>, vulnDb: unknown) {
    mockListFindings.mockResolvedValue({ items: [], total: 0 });
    mockUseQuery.mockImplementation((opts: { queryKey: unknown[] }) => {
      if (opts.queryKey?.[1] === "findings") {
        return { data: { items: [], total: 0 }, isLoading: false, isError: false };
      }
      if (opts.queryKey?.[1] === "vuln-db") {
        return { data: vulnDb, isLoading: false, isError: false };
      }
      return { data: scan, isLoading: false, isError: false };
    });
  }

  it("shows the database the scan ran against and how old it was then", () => {
    setup(DB_SCAN, null);
    render(<SecurityScanDetailPage />);
    const field = screen.getByTestId("scan-vuln-db");
    expect(field).toHaveTextContent("trivy-db-v2");
    expect(field).toHaveTextContent("built");
    expect(field).toHaveTextContent("30 days before the scan");
  });

  it("flags a scan whose database was past the instance's limit", () => {
    setup(DB_SCAN, {
      checked_at: "2026-05-01T00:00:00Z",
      max_age_seconds: 7 * DAY,
      any_stale: true,
      affects_verdicts: false,
      engines: [],
    });
    render(<SecurityScanDetailPage />);
    const notice = screen.getByTestId("scan-vuln-db-stale");
    expect(notice).toHaveTextContent("Scanned on an out-of-date database");
    expect(notice).toHaveTextContent("built 30 days before this scan, past the current 7-day limit");
  });

  it("does not flag within the limit, with the check off, or without the report", () => {
    for (const vulnDb of [
      { max_age_seconds: 31 * DAY, engines: [] },
      { max_age_seconds: null, engines: [] },
      null,
    ]) {
      setup(DB_SCAN, vulnDb);
      render(<SecurityScanDetailPage />);
      expect(screen.getByTestId("scan-vuln-db")).toBeInTheDocument();
      expect(screen.queryByTestId("scan-vuln-db-stale")).not.toBeInTheDocument();
      cleanup();
    }
  });

  it("labels a live feed's date as its query time and never flags it", () => {
    setup(
      { ...DB_SCAN, vuln_db_version: "live:osv" },
      { max_age_seconds: 1, engines: [] },
    );
    render(<SecurityScanDetailPage />);
    expect(screen.getByTestId("scan-vuln-db")).toHaveTextContent("queried");
    expect(screen.getByTestId("scan-vuln-db")).not.toHaveTextContent("before the scan");
    expect(screen.queryByTestId("scan-vuln-db-stale")).not.toBeInTheDocument();
  });

  it("hides the field on a scan from an older backend", () => {
    setup(SCAN, null);
    render(<SecurityScanDetailPage />);
    expect(screen.queryByTestId("scan-vuln-db")).not.toBeInTheDocument();
  });
});
