// @vitest-environment jsdom
// Paging through the real SDK client: only `fetch` is replaced (#1456).
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { client } from "@artifact-keeper/sdk/client";

import "@/lib/sdk-client";
import { ArtifactScansSection } from "../artifact-scans-section";

const auth = vi.hoisted(() => ({ user: { is_admin: true } }));
vi.mock("@/providers/auth-provider", () => ({ useAuth: () => auth }));

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

/** What the server holds: raw rows per page after folding, and the raw total. */
let pages: Record<string, number>;
let total: number;
let requested: string[];

function row(id: string) {
  return {
    id,
    artifact_id: "a1",
    repository_id: "r1",
    scan_type: "grype",
    status: "completed",
    findings_count: 0,
    critical_count: 0,
    high_count: 0,
    medium_count: 0,
    low_count: 0,
    info_count: 0,
    created_at: "2026-11-01T00:00:00Z",
  };
}

const fetchMock = vi.fn(async (input: Request | string) => {
  const url = new URL(typeof input === "string" ? input : input.url);
  requested.push(url.search);
  const page = url.searchParams.get("page") ?? "1";
  const items = Array.from({ length: pages[page] ?? 0 }, (_, i) => row(`p${page}-${i}`));
  return new Response(JSON.stringify({ items, total }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});

let queryClient: QueryClient;

function renderSection() {
  render(
    <QueryClientProvider client={queryClient}>
      <ArtifactScansSection artifactId="a1" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  requested = [];
  client.setConfig({ baseUrl: "http://localhost:3000", fetch: fetchMock as typeof fetch });
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // The issue's numbers: 24 rows, of which the first page folds 20 into 14.
  pages = { "1": 14, "2": 4 };
  total = 24;
});
afterEach(() => cleanup());

const rowCount = () => screen.getAllByRole("row").length - 1;

describe("ArtifactScansSection paging (#1456)", () => {
  it("shows the server's total and reaches the older scans with the pager", async () => {
    renderSection();
    expect(await screen.findByText("24 scans")).toBeInTheDocument();
    expect(screen.getByText("1-20 of 24")).toBeInTheDocument();
    expect(rowCount()).toBe(14);

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("21-24 of 24")).toBeInTheDocument();
    await vi.waitFor(() => expect(rowCount()).toBe(4));
    expect(requested).toEqual(["?page=1&per_page=20", "?page=2&per_page=20"]);
  });

  it("goes back to the last page when the list has shrunk", async () => {
    renderSection();
    await screen.findByText("24 scans");
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await vi.waitFor(() => expect(rowCount()).toBe(4));

    pages = { "1": 5 };
    total = 5;
    await queryClient.invalidateQueries();
    expect(await screen.findByText("1-5 of 5")).toBeInTheDocument();
    await vi.waitFor(() => expect(rowCount()).toBe(5));
  });
});

describe("ArtifactScansSection links (#1465)", () => {
  it("links to the admin-only scan page for administrators only", async () => {
    renderSection();
    expect(await screen.findAllByRole("link", { name: "View findings" })).toHaveLength(14);
    cleanup();

    auth.user.is_admin = false;
    renderSection();
    expect(await screen.findByText("24 scans")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
    auth.user.is_admin = true;
  });
});
