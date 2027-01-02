// @vitest-environment jsdom
// Reused scans share their source's id; the table must keep them apart (#1389).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
const api = vi.hoisted(() => ({ listScans: vi.fn(), triggerScan: vi.fn() }));
vi.mock("@/lib/api/security", () => ({ securityApi: api }));
vi.mock("@/hooks/use-repositories", () => ({
  useRepositories: () => ({ data: undefined }),
}));

import SecurityScansPage from "./page";

const row = (id: string, artifact: string, started: string) => ({
  id,
  artifact_id: artifact,
  artifact_name: artifact,
  repository_id: "r1",
  scan_type: "grype",
  status: "completed",
  findings_count: 0,
  started_at: started,
  completed_at: started,
});

beforeEach(() => {
  api.listScans.mockResolvedValue({
    items: [
      row("source", "tag-1.0.0", "2026-11-01T00:00:00Z"),
      row("source", "tag-latest", "2026-11-02T00:00:00Z"),
      row("other", "other", "2026-11-03T00:00:00Z"),
    ],
    total: 3,
  });
});
afterEach(() => cleanup());

describe("scan rows that share an id", () => {
  it("keeps every row once while sorting", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SecurityScansPage />
      </QueryClientProvider>,
    );
    await screen.findByText("tag-latest");
    for (let i = 0; i < 5; i++) {
      fireEvent.click(screen.getByRole("button", { name: "Sort by Started" }));
    }
    expect(screen.getAllByText(/^(tag-|other)/).map((e) => e.textContent)).toEqual([
      "tag-1.0.0",
      "tag-latest",
      "other",
    ]);
  });
});
