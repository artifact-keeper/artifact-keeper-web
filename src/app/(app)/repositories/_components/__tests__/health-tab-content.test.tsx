// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";
import React from "react";

import type { Artifact } from "@/types";
import type { ArtifactHealth } from "@/types/quality-gates";

const mockUseQuery = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: unknown) => mockUseQuery(opts),
}));

vi.mock("@/lib/api/quality-gates", () => ({
  qualityGatesApi: { getArtifactHealth: vi.fn() },
}));

vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children: React.ReactNode }) => (
    <span data-testid="tooltip">{children}</span>
  ),
}));

vi.mock("@/components/ui/progress", () => ({
  Progress: ({ value, className }: { value?: number | null; className?: string }) => (
    <div data-testid="progress" data-value={String(value)} className={className} />
  ),
}));

import { HealthTabContent } from "../health-tab-content";

const artifact = { id: "a-1" } as Artifact;

function makeHealth(overrides: Partial<ArtifactHealth> = {}): ArtifactHealth {
  return {
    artifact_id: "a-1",
    health_score: 82,
    health_grade: "B",
    security_score: 90,
    license_score: 70,
    quality_score: 80,
    metadata_score: 75,
    total_issues: 2,
    critical_issues: 0,
    checks_passed: 3,
    checks_total: 4,
    last_checked_at: null,
    ...overrides,
  };
}

function withHealth(health: ArtifactHealth) {
  mockUseQuery.mockReturnValue({ data: health, isLoading: false, error: null });
}

beforeEach(() => mockUseQuery.mockReset());
afterEach(cleanup);

describe("HealthTabContent", () => {
  it("shows the score, grade and overall progress bar for a rated artifact (1.12.x shape)", () => {
    withHealth(makeHealth());
    render(<HealthTabContent artifact={artifact} />);

    expect(screen.getByText("B")).toBeInTheDocument();
    expect(screen.getByText("82")).toBeInTheDocument();
    expect(screen.queryByText("Unrated")).not.toBeInTheDocument();
    expect(screen.queryByTestId("health-unrated-note")).not.toBeInTheDocument();
    // Overall bar plus one per component.
    const bars = screen.getAllByTestId("progress");
    expect(bars).toHaveLength(5);
    expect(bars[0]).toHaveAttribute("data-value", "82");
  });

  it("says that the security value is the repository's, not the file's (#1391)", () => {
    withHealth(makeHealth({ security_score: 0 }));
    render(<HealthTabContent artifact={artifact} />);

    expect(screen.getByText("Repository security")).toBeInTheDocument();
    expect(screen.queryByText("Security")).toBeNull();
    expect(screen.getByText(/security score of the whole repository/i)).toBeInTheDocument();
  });

  it("shows an unrated artifact as Unrated, not 0/100 with an empty grade (#1280)", () => {
    withHealth(
      makeHealth({
        health_score: null,
        health_grade: null,
        security_score: null,
        license_score: null,
        quality_score: null,
        metadata_score: null,
        total_issues: 0,
        checks_passed: 0,
        checks_total: 0,
      }),
    );
    render(<HealthTabContent artifact={artifact} />);

    expect(screen.getByText("Unrated")).toBeInTheDocument();
    expect(screen.getByText("No score")).toBeInTheDocument();
    expect(screen.getByTestId("health-unrated-note")).toHaveTextContent(
      /No checks have run for this artifact yet.*minimum health score still refuses/,
    );
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    // No overall bar; the four component rows keep theirs and read N/A.
    expect(screen.getAllByTestId("progress")).toHaveLength(4);
    expect(screen.getAllByText("N/A")).toHaveLength(4);
  });

  it("shows Unrated when the score is null even if a grade is present", () => {
    withHealth(makeHealth({ health_score: null, health_grade: "A" }));
    render(<HealthTabContent artifact={artifact} />);

    expect(screen.getByText("Unrated")).toBeInTheDocument();
    expect(screen.queryByText("A")).not.toBeInTheDocument();
  });
});
