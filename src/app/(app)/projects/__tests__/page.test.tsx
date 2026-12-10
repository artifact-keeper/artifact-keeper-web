// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@tanstack/react-query", () => ({
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

const mockUseAuth = vi.hoisted(() => vi.fn());
vi.mock("@/providers/auth-provider", () => ({ useAuth: () => mockUseAuth() }));

const mockUseProjects = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-projects", () => ({ useProjects: (o: unknown) => mockUseProjects(o) }));

import ProjectsPage from "../page";

const project = (over: object = {}) => ({
  id: "p1",
  key: "alpha",
  name: "Alpha",
  description: "Team Alpha",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  mockUseAuth.mockReturnValue({ user: { id: "u1", is_admin: true } });
  mockUseProjects.mockReturnValue({ data: [project()], isLoading: false, isError: false, error: null });
});
afterEach(cleanup);

describe("ProjectsPage", () => {
  it("lists the projects", () => {
    render(<ProjectsPage />);
    expect(screen.getByText("Alpha")).toBeInTheDocument();
    expect(screen.getByText("Team Alpha")).toBeInTheDocument();
  });

  it("does not request the global-admin-only list for a user who is not a global admin", () => {
    mockUseAuth.mockReturnValue({ user: { id: "u1", is_admin: false } });
    render(<ProjectsPage />);
    expect(mockUseProjects).toHaveBeenCalledWith(expect.objectContaining({ isGlobalAdmin: false }));
  });

  it("shows hidden and bidi characters in a project's name and description visibly (#988 review)", () => {
    mockUseProjects.mockReturnValue({
      data: [project({ name: "\u202eAlpha", description: "Team \u200bAlpha" })],
      isLoading: false,
      isError: false,
      error: null,
    });
    render(<ProjectsPage />);
    expect(screen.getByText("[U+202E]Alpha")).toBeInTheDocument();
    expect(screen.getByText("Team [U+200B]Alpha")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/[\u202e\u200b]/);
  });

  it("offers New project only to a global admin", () => {
    render(<ProjectsPage />);
    expect(screen.getAllByRole("button", { name: /new project/i }).length).toBeGreaterThan(0);
    cleanup();
    mockUseAuth.mockReturnValue({ user: { id: "u1", is_admin: false } });
    render(<ProjectsPage />);
    expect(screen.queryByRole("button", { name: /new project/i })).toBeNull();
  });

  it("says the list is the projects they administer, for a non-admin", () => {
    mockUseAuth.mockReturnValue({ user: { id: "u1", is_admin: false } });
    render(<ProjectsPage />);
    expect(screen.getByText(/projects you administer/i)).toBeInTheDocument();
  });

  it("shows the error, not an empty state, when the list fails", () => {
    mockUseProjects.mockReturnValue({ data: undefined, isLoading: false, isError: true, error: new Error("boom") });
    render(<ProjectsPage />);
    expect(screen.getByText("Could not load projects")).toBeInTheDocument();
  });
});
