// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";
import React from "react";

vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children: React.ReactNode }) => (
    <span data-testid="tooltip">{children}</span>
  ),
}));

import { HealthBadge, UNRATED_EXPLANATION } from "./health-badge";

afterEach(cleanup);

describe("HealthBadge", () => {
  it("shows the letter in its grade colour and the score in the tooltip", () => {
    render(<HealthBadge grade="B" score={84.6} />);
    const badge = screen.getByText("B");
    expect(badge.className).toContain("bg-blue-100");
    expect(screen.getByTestId("tooltip")).toHaveTextContent("Score: 85/100");
  });

  it("shows a null grade as a muted Unrated badge (#1280)", () => {
    render(<HealthBadge grade={null} score={null} />);
    const badge = screen.getByText("Unrated");
    expect(badge.className).toContain("bg-muted");
    expect(badge.className).toContain("text-muted-foreground");
    expect(screen.getByTestId("tooltip")).toHaveTextContent(UNRATED_EXPLANATION);
    expect(screen.queryByText(/\/100/)).not.toBeInTheDocument();
  });

  it("treats an empty grade as Unrated rather than an empty badge", () => {
    render(<HealthBadge grade="" />);
    expect(screen.getByText("Unrated")).toBeInTheDocument();
  });
});
