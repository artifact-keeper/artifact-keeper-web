// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import type { ReactNode } from "react";
import { render, screen, cleanup } from "@testing-library/react";

// Radix measures with ResizeObserver, which jsdom lacks: render the tooltip
// content inline so its text can be asserted.
vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children: ReactNode }) => (
    <div data-testid="tooltip-content">{children}</div>
  ),
}));
import { TokenScopeBadges } from "../token-scope-badges";

describe("TokenScopeBadges (#1279)", () => {
  afterEach(cleanup);

  it("renders each scope as a badge", () => {
    render(<TokenScopeBadges scopes={["read:artifacts", "delete:artifacts"]} />);
    expect(screen.getByText("read:artifacts")).toBeInTheDocument();
    expect(screen.getByText("delete:artifacts")).toBeInTheDocument();
  });

  it("does not mark a token that can read", () => {
    render(<TokenScopeBadges scopes={["write:artifacts"]} />);
    expect(screen.queryByTestId("token-no-read-scope")).toBeNull();
  });

  it("marks a token without a read, write or wildcard scope", () => {
    render(<TokenScopeBadges scopes={["delete:artifacts"]} />);
    const marker = screen.getByTestId("token-no-read-scope");
    expect(marker).toHaveTextContent("No read scope");
    // Focusable, so the explanation is reachable by keyboard.
    expect(marker).toHaveAttribute("tabindex", "0");
    expect(screen.getByTestId("tooltip-content")).toHaveTextContent(
      /From backend 1\.13\.0 a token's scopes also bound what it can read/
    );
  });

  it("marks a stored token with an empty scope list", () => {
    render(<TokenScopeBadges scopes={[]} />);
    expect(screen.getByTestId("token-no-read-scope")).toBeInTheDocument();
  });

  it("does not mark a token whose scopes were not reported", () => {
    render(<TokenScopeBadges scopes={undefined} />);
    expect(screen.queryByTestId("token-no-read-scope")).toBeNull();
  });
});
